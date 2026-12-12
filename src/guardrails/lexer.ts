/**
 * Shell lexer for the guardrail engine (round 9, see engine.ts docstring).
 *
 * `tokenize` runs one forward pass of a finite-state machine over the code
 * points of a command line and returns a token tree. The quote states are
 * none / single / double / ansi-c; comments and heredoc bodies are lexed as
 * their own tokens. At `$(`, `$((`, `((` and a backtick the lexer re-enters
 * itself (`lexRegion`) on the inner region, in "paren", "arith" or "top"
 * mode, and attaches the inner tokens as `children`. Every token carries
 * `[start, end)` code-point offsets into the original command; nothing here
 * builds or mutates a view of the command, the engine renders its masked and
 * revealed views from these tokens.
 *
 * The transitions are exactly those of the pre-round-9 `scanRegion`, which
 * eight review rounds hardened, including its bounded reads and its depth
 * limit. They are not "cleaned up" on purpose: any change here is a change in
 * what the guardrails see.
 *
 * `readWord` is a second, word-level reader used by the engine's text-sink
 * and nested-command extractors. It performs bash-style quote removal on a
 * single word and keeps its own historical semantics (for example
 * `skipBalancedParens` ignores quotes), which differ from the main lexer in
 * edge cases; unifying the two would change behaviour.
 */

export const MAX_SCAN_DEPTH = 64;
export const OPERATOR_CHARS = new Set([";", "&", "|", "(", ")", "<", ">"]);
const ANSI_C_ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r" };

export type RegionMode = "top" | "paren" | "arith";
export type QuoteKind = "single" | "double" | "ansi-c";

interface Span {
  start: number;
  end: number;
}

/** Unquoted text. Rendered unchanged in both views. */
export interface LexemeToken extends Span {
  type: "word" | "blank" | "newline" | "operator";
}

export interface CommentToken extends Span {
  type: "comment";
}

/** `<<WORD` / `<<-WORD`, from the first `<` to the end of the delimiter word. */
export interface HeredocOperatorToken extends Span {
  type: "heredoc-op";
  delimiter: string;
  stripTabs: boolean;
  expand: boolean;
}

/**
 * Heredoc body lines, terminator line included. `children` holds the
 * command substitutions and backticks of an unquoted-delimiter body, which
 * bash expands.
 */
export interface HeredocBodyToken extends Span {
  type: "heredoc-body";
  delimiter: string;
  terminated: boolean;
  children: Token[];
}

/**
 * A quoted span. `[start, contentStart)` is the opening delimiter (`'`, `"`
 * or `$'`), `[contentEnd, end)` the closing one when `terminated`. An
 * unterminated span runs to the end of its region.
 */
export interface QuotedToken extends Span {
  type: "quoted";
  quote: QuoteKind;
  contentStart: number;
  contentEnd: number;
  terminated: boolean;
  parts: QuotedPart[];
}

/** Literal content of a quoted span, escapes included. */
export interface ContentToken extends Span {
  type: "content";
}

/** `$(...)`. `body` is the text bash executes; `end` includes the `)`. */
export interface SubstitutionToken extends Span {
  type: "substitution";
  body: string;
  children: Token[];
}

/** A backtick substitution. `children` is null when it was not lexed (inside double quotes, heredoc bodies, or at the depth limit). */
export interface BacktickToken extends Span {
  type: "backtick";
  body: string;
  children: Token[] | null;
}

/** `$((...))` or `((...))`. */
export interface ArithmeticToken extends Span {
  type: "arithmetic";
  children: Token[];
}

/** A `$(` reached at MAX_SCAN_DEPTH: not descended into. */
export interface DepthLimitToken extends Span {
  type: "depth-limit";
}

export type EmbeddedToken = SubstitutionToken | BacktickToken | ArithmeticToken | DepthLimitToken;
export type QuotedPart = ContentToken | EmbeddedToken;
export type Token =
  | LexemeToken
  | CommentToken
  | HeredocOperatorToken
  | HeredocBodyToken
  | QuotedToken
  | EmbeddedToken;

export interface RegionResult {
  tokens: Token[];
  /** Index of the first unmatched `)` in "paren"/"arith" mode, otherwise the limit. */
  end: number;
}

interface Step<T> {
  token: T;
  /** Index of the last character the step consumed; lexing resumes after it. */
  last: number;
}

interface PendingHeredoc {
  delim: string;
  stripTabs: boolean;
  expand: boolean;
}

export function isBlank(ch: string | undefined): boolean {
  return ch === " " || ch === "\t";
}

export function isWordBreak(ch: string | undefined): boolean {
  return ch === undefined || isBlank(ch) || ch === "\n" || OPERATOR_CHARS.has(ch);
}

export function tokenize(command: string): Token[] {
  const chars = [...command];
  return lexRegion(chars, 0, chars.length, "top", 0).tokens;
}

export function lexRegion(
  chars: string[],
  start: number,
  limit: number,
  mode: RegionMode,
  depth: number,
): RegionResult {
  const tokens: Token[] = [];
  const pending: PendingHeredoc[] = [];
  let quote: QuotedToken | null = null;
  let wordStart = true;
  let parenDepth = 0;

  const emit = (type: LexemeToken["type"], from: number, to: number): void => {
    const last = tokens[tokens.length - 1];
    if (last !== undefined && last.type === type && last.end === from) {
      last.end = to;
    } else {
      tokens.push({ type, start: from, end: to });
    }
  };

  const addContent = (q: QuotedToken, from: number, to: number): void => {
    const last = q.parts[q.parts.length - 1];
    if (last !== undefined && last.type === "content" && last.end === from) {
      last.end = to;
    } else {
      q.parts.push({ type: "content", start: from, end: to });
    }
  };

  const open = (kind: QuoteKind, at: number, delimiterLength: number): QuotedToken => {
    const q: QuotedToken = {
      type: "quoted",
      quote: kind,
      start: at,
      end: limit,
      contentStart: at + delimiterLength,
      contentEnd: limit,
      terminated: false,
      parts: [],
    };
    tokens.push(q);
    return q;
  };

  const close = (q: QuotedToken, at: number): void => {
    q.contentEnd = at;
    q.end = at + 1;
    q.terminated = true;
  };

  for (let i = start; i < limit; i++) {
    const ch = chars[i];
    const next = i + 1 < limit ? chars[i + 1] : undefined;

    if (quote !== null) {
      if (quote.quote === "single") {
        if (ch === "'") {
          close(quote, i);
          quote = null;
        } else {
          addContent(quote, i, i + 1);
        }
        continue;
      }
      if (ch === "\\" && next !== undefined) {
        addContent(quote, i, i + 2);
        i++;
        continue;
      }
      if (quote.quote === "ansi-c") {
        if (ch === "'") {
          close(quote, i);
          quote = null;
        } else {
          addContent(quote, i, i + 1);
        }
        continue;
      }
      if (ch === '"') {
        close(quote, i);
        quote = null;
      } else if (ch === "$" && next === "(") {
        const step = lexDollarParen(chars, i, limit, depth);
        quote.parts.push(step.token);
        i = step.last;
      } else if (ch === "`") {
        const step = lexBackticks(chars, i, limit, false, depth);
        quote.parts.push(step.token);
        i = step.last;
      } else {
        addContent(quote, i, i + 1);
      }
      continue;
    }

    if (ch === "\\" && next !== undefined) {
      if (next !== "\n") {
        wordStart = false;
      }
      emit("word", i, i + 2);
      i++;
      continue;
    }

    if (ch === "\n") {
      emit("newline", i, i + 1);
      if (pending.length > 0) {
        i = lexHeredocBodies(chars, i + 1, limit, pending, depth, tokens) - 1;
        pending.length = 0;
      }
      wordStart = true;
      continue;
    }

    if (isBlank(ch)) {
      emit("blank", i, i + 1);
      wordStart = true;
      continue;
    }

    if (ch === "#" && wordStart && mode !== "arith") {
      let j = i;
      while (j < limit && chars[j] !== "\n") {
        j++;
      }
      tokens.push({ type: "comment", start: i, end: j });
      i = j - 1;
      continue;
    }

    if (ch === "'") {
      quote = open("single", i, 1);
    } else if (ch === '"') {
      quote = open("double", i, 1);
    } else if (ch === "$" && next === "'") {
      quote = open("ansi-c", i, 2);
      i++;
    } else if (ch === "$" && next === "(") {
      const step = lexDollarParen(chars, i, limit, depth);
      tokens.push(step.token);
      i = step.last;
    } else if (ch === "`") {
      const step = lexBackticks(chars, i, limit, true, depth);
      tokens.push(step.token);
      i = step.last;
    } else if (ch === "(" && next === "(" && wordStart && mode !== "arith" && depth < MAX_SCAN_DEPTH) {
      const step = lexArithmetic(chars, i, i + 2, limit, depth);
      tokens.push(step.token);
      i = step.last;
    } else if (ch === "<" && next === "<" && mode !== "arith") {
      if (chars[i + 2] === "<") {
        emit("operator", i, Math.min(i + 3, limit));
        i += 2;
        wordStart = true;
        continue;
      }
      let j = i + 2;
      const stripTabs = chars[j] === "-";
      if (stripTabs) {
        j++;
      }
      while (j < limit && isBlank(chars[j])) {
        j++;
      }
      const word = readWord(chars, j, limit);
      if (word.end > j) {
        pending.push({ delim: word.value, stripTabs, expand: !word.quoted });
        tokens.push({
          type: "heredoc-op",
          start: i,
          end: word.end,
          delimiter: word.value,
          stripTabs,
          expand: !word.quoted,
        });
        i = word.end - 1;
      } else {
        emit("operator", i, i + 2);
        i++;
        wordStart = true;
        continue;
      }
    } else if (mode !== "top" && ch === "(") {
      parenDepth++;
      emit("operator", i, i + 1);
      wordStart = true;
      continue;
    } else if (mode !== "top" && ch === ")") {
      if (parenDepth === 0) {
        return { tokens, end: i };
      }
      parenDepth--;
      emit("operator", i, i + 1);
      wordStart = true;
      continue;
    } else {
      const isOperator = OPERATOR_CHARS.has(ch);
      emit(isOperator ? "operator" : "word", i, i + 1);
      wordStart = isOperator;
      continue;
    }
    wordStart = false;
  }

  return { tokens, end: limit };
}

/** `i` is at the `$` of `$(`. */
function lexDollarParen(
  chars: string[],
  i: number,
  limit: number,
  depth: number,
): Step<SubstitutionToken | ArithmeticToken | DepthLimitToken> {
  if (depth >= MAX_SCAN_DEPTH) {
    return { token: { type: "depth-limit", start: i, end: i + 2 }, last: i + 1 };
  }
  if (chars[i + 2] === "(") {
    return lexArithmetic(chars, i, i + 3, limit, depth);
  }
  const inner = lexRegion(chars, i + 2, limit, "paren", depth + 1);
  return {
    token: {
      type: "substitution",
      start: i,
      end: Math.min(inner.end + 1, limit),
      body: chars.slice(i + 2, inner.end).join(""),
      children: inner.tokens,
    },
    last: inner.end,
  };
}

/** `start` is the first character of `$((` or `((`, `bodyStart` the first after it. */
function lexArithmetic(
  chars: string[],
  start: number,
  bodyStart: number,
  limit: number,
  depth: number,
): Step<ArithmeticToken> {
  const inner = lexRegion(chars, bodyStart, limit, "arith", depth + 1);
  const close = inner.end;
  const last = close + 1 < limit && chars[close + 1] === ")" ? close + 1 : close;
  return {
    token: { type: "arithmetic", start, end: Math.min(last + 1, limit), children: inner.tokens },
    last,
  };
}

/** `i` is at the opening backtick. Backticks do not nest: they end at the next unescaped one. */
function lexBackticks(
  chars: string[],
  i: number,
  limit: number,
  lexInner: boolean,
  depth: number,
): Step<BacktickToken> {
  let j = i + 1;
  while (j < limit && chars[j] !== "`") {
    j += chars[j] === "\\" ? 2 : 1;
  }
  const close = Math.min(j, limit);
  const children =
    lexInner && depth < MAX_SCAN_DEPTH ? lexRegion(chars, i + 1, close, "top", depth + 1).tokens : null;
  return {
    token: {
      type: "backtick",
      start: i,
      end: Math.min(close + 1, limit),
      body: chars.slice(i + 1, close).join("").replace(/\\([\\`$])/g, "$1"),
      children,
    },
    last: close,
  };
}

/** Substitutions bash expands inside an unquoted-delimiter heredoc body. */
function lexBodySubstitutions(chars: string[], from: number, to: number, depth: number): Token[] {
  const tokens: Token[] = [];
  for (let i = from; i < to; i++) {
    const ch = chars[i];
    if (ch === "\\") {
      i++;
    } else if (ch === "$" && chars[i + 1] === "(") {
      const step = lexDollarParen(chars, i, to, depth);
      tokens.push(step.token);
      i = step.last;
    } else if (ch === "`") {
      const step = lexBackticks(chars, i, to, false, depth);
      tokens.push(step.token);
      i = step.last;
    }
  }
  return tokens;
}

/** `p` is the first character after the newline. Returns the first index after the last body. */
function lexHeredocBodies(
  chars: string[],
  p: number,
  limit: number,
  pending: PendingHeredoc[],
  depth: number,
  tokens: Token[],
): number {
  for (const doc of pending) {
    const bodyStart = p;
    let bodyEnd = limit;
    let terminated = false;
    while (p < limit) {
      let lineEnd = p;
      while (lineEnd < limit && chars[lineEnd] !== "\n") {
        lineEnd++;
      }
      let line = chars.slice(p, lineEnd).join("");
      if (doc.stripTabs) {
        line = line.replace(/^\t+/, "");
      }
      const isTerminator = line === doc.delim;
      if (isTerminator) {
        bodyEnd = p;
      }
      p = lineEnd < limit ? lineEnd + 1 : limit;
      if (isTerminator) {
        terminated = true;
        break;
      }
    }
    tokens.push({
      type: "heredoc-body",
      start: bodyStart,
      end: p,
      delimiter: doc.delim,
      terminated,
      children: doc.expand ? lexBodySubstitutions(chars, bodyStart, bodyEnd, depth) : [],
    });
  }
  return p;
}

export function skipBalancedParens(chars: string[], i: number, limit: number): number {
  let depth = 0;
  for (; i < limit; i++) {
    if (chars[i] === "\\") {
      i++;
    } else if (chars[i] === "(") {
      depth++;
    } else if (chars[i] === ")") {
      depth--;
      if (depth === 0) {
        return i + 1;
      }
    }
  }
  return limit;
}

export interface ShellWord {
  /** The word after quote removal. */
  value: string;
  end: number;
  /** True if any part of the word was quoted or escaped. */
  quoted: boolean;
}

/**
 * Reads one shell word starting at `i` with quote removal. When `ranges` is
 * given, the content range of every quoted part is appended to it.
 */
export function readWord(
  chars: string[],
  i: number,
  limit: number,
  ranges?: Array<[number, number]>,
): ShellWord {
  let value = "";
  let quoted = false;
  while (i < limit && !isWordBreak(chars[i])) {
    const ch = chars[i];
    const next = chars[i + 1];
    if (ch === "\\") {
      quoted = true;
      if (i + 1 < limit && next !== "\n") {
        value += next;
      }
      i += 2;
    } else if (ch === "'") {
      quoted = true;
      i++;
      const from = i;
      while (i < limit && chars[i] !== "'") {
        value += chars[i++];
      }
      ranges?.push([from, i]);
      i++;
    } else if (ch === "$" && next === "'") {
      quoted = true;
      i += 2;
      const from = i;
      while (i < limit && chars[i] !== "'") {
        if (chars[i] === "\\" && i + 1 < limit) {
          value += ANSI_C_ESCAPES[chars[i + 1]] ?? chars[i + 1];
          i += 2;
        } else {
          value += chars[i++];
        }
      }
      ranges?.push([from, Math.min(i, limit)]);
      i++;
    } else if (ch === '"') {
      quoted = true;
      i++;
      const from = i;
      while (i < limit && chars[i] !== '"') {
        if (chars[i] === "\\" && i + 1 < limit && '"\\$`\n'.includes(chars[i + 1])) {
          if (chars[i + 1] !== "\n") {
            value += chars[i + 1];
          }
          i += 2;
        } else {
          value += chars[i++];
        }
      }
      ranges?.push([from, Math.min(i, limit)]);
      i++;
    } else if (ch === "$" && next === "(") {
      const end = skipBalancedParens(chars, i + 1, limit);
      value += chars.slice(i, end).join("");
      i = end;
    } else if (ch === "`") {
      let j = i + 1;
      while (j < limit && chars[j] !== "`") {
        j += chars[j] === "\\" ? 2 : 1;
      }
      const end = Math.min(j + 1, limit);
      value += chars.slice(i, end).join("");
      i = end;
    } else {
      value += ch;
      i++;
    }
  }
  return { value, end: Math.min(i, limit), quoted };
}
