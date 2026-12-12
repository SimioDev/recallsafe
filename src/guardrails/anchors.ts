/**
 * Command-position anchoring over the token stream (round 10 in the
 * project's count, round 9 in the engine.ts docstring).
 *
 * The engine renders the token tree into a `hidden` map: one flag per code
 * point, set where the masked view hides the character (quoted content,
 * comments, heredoc bodies except their newlines, substitutions embedded in
 * double quotes). Every function here reads only the original characters at
 * positions the token stream left visible, plus `hidden` itself, and returns
 * code-point offsets. Nothing here runs a regular expression over a rendered
 * string.
 *
 * The three anchor grammars are the ones rounds 5 to 8 settled on and are
 * kept exactly, including where they are looser or stricter than the lexer's
 * own notion of a word start:
 *
 * - Nested-execution names (`bash -c`, `eval`, `psql`, `mysql`, `su`, `ssh`)
 *   are deliberately loose. A false site only feeds a real recursive
 *   re-check, so it can cost work but never hide an operand. A name counts
 *   after ANY character in NAME_BOUNDARY, not only after a lexer separator:
 *   JavaScript whitespace (`\r`, `\f`, `\v`, NBSP, U+2028, U+FEFF ... as
 *   well as space, tab and newline), `; & | ( )` and a backtick, whether
 *   that character is escaped, sits inside a heredoc delimiter or closes a
 *   substitution. `<` and `>` are lexer operators but not name boundaries.
 * - Text-sink commands (`echo`, `grep`, `sed` ...) are strict, because a
 *   false site HIDES what follows in the revealed view (round 7, finding G).
 *   They count only at a statement start: the start of the command or after
 *   STATEMENT_SEP (`; & | ( )`, a backtick, a newline, but not `\r`), through
 *   blanks, shell keywords and `VAR=value` assignments.
 * - Text-sink flags (`-m`, `--message`, `-t` ...) count at the start of the
 *   command or after a space or tab.
 */

const NAME_BOUNDARY = /^[\s;&|()`]$/;
const STATEMENT_SEP = new Set([";", "&", "|", "(", ")", "`", "\n"]);
const WHITESPACE = /^\s$/;
const ASSIGNMENT_HEAD = /^[A-Za-z_]$/;
const ASSIGNMENT_TAIL = /^\w$/;
const FLAG_LETTER = /^[a-zA-Z]$/;
const FLAG_FOLLOWER = new Set([" ", "\t", "=", '"', "'", "$"]);

const TEXT_SINKS = ["echo", "printf", "grep", "egrep", "fgrep", "rg", "sed", "awk", "gawk", "mawk", "nawk"];
// `sudo`/`xargs` prefixes and shell keywords that introduce a command (round 8
// post-review fix), tried in this order and each followed by blanks.
const COMMAND_PREFIXES = [
  "sudo",
  "xargs",
  "if",
  "then",
  "else",
  "elif",
  "do",
  "while",
  "until",
  "time",
  "nice",
  "command",
  "env",
  "!",
  "{",
];
// Long sink flags, and `-t`/`-k` (test runners' name filters, round 8).
const TEXT_FLAG_WORDS = ["-t", "-k", "--message", "--title", "--body", "--grep", "--testNamePattern"];

export interface Surface {
  chars: string[];
  /** 1 where the masked view hides the character. */
  hidden: Uint8Array;
}

function shownAt(surface: Surface, k: number): boolean {
  return k < surface.chars.length && surface.hidden[k] === 0;
}

function shownIs(surface: Surface, k: number, test: (ch: string) => boolean): boolean {
  return shownAt(surface, k) && test(surface.chars[k]);
}

/** `[\w./-]`: the characters of a command name and of its directory. */
function isPathChar(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (
    ch.length === 1 &&
    ((c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c === 0x5f || c === 0x2e || c === 0x2f || c === 0x2d)
  );
}

function isBlankChar(ch: string): boolean {
  return ch === " " || ch === "\t";
}

function shownText(surface: Surface, k: number, text: string): boolean {
  let i = 0;
  for (const ch of text) {
    if (!shownAt(surface, k + i) || surface.chars[k + i] !== ch) {
      return false;
    }
    i++;
  }
  return true;
}

/** End of the run of visible path characters (`[\w./-]`) starting at `k`. */
function pathRunEnd(surface: Surface, k: number): number {
  while (k < surface.chars.length && surface.hidden[k] === 0 && isPathChar(surface.chars[k])) {
    k++;
  }
  return k;
}

/**
 * Whether the visible run `[from, to)` is `name` or a path ending in
 * `/name`, and is followed by a blank.
 */
function namesCommand(surface: Surface, from: number, to: number, names: readonly string[], allowPath: boolean): boolean {
  if (!shownIs(surface, to, isBlankChar)) {
    return false;
  }
  return names.some((name) => {
    const start = to - name.length;
    if (start < from || !(start === from || (allowPath && surface.chars[start - 1] === "/"))) {
      return false;
    }
    return shownText(surface, start, name);
  });
}

/**
 * Visible runs of path characters that start the command or follow a
 * visible NAME_BOUNDARY character and are followed by a blank: every place
 * a nested-execution name can sit. Computed once per surface and shared by
 * all extractors.
 */
const commandWordCache = new WeakMap<Surface, Array<[number, number]>>();

function commandWords(surface: Surface): Array<[number, number]> {
  const cached = commandWordCache.get(surface);
  if (cached !== undefined) {
    return cached;
  }
  const { chars, hidden } = surface;
  const words: Array<[number, number]> = [];
  for (let p = 0; p < chars.length; p++) {
    if (hidden[p] !== 0 || !isPathChar(chars[p])) {
      continue;
    }
    const end = pathRunEnd(surface, p);
    const atBoundary = p === 0 || shownIs(surface, p - 1, (ch) => NAME_BOUNDARY.test(ch));
    if (atBoundary && shownIs(surface, end, isBlankChar)) {
      words.push([p, end]);
    }
    p = end - 1;
  }
  commandWordCache.set(surface, words);
  return words;
}

/**
 * Ends of the nested-execution command names in `names`, in source order:
 * command words that are `name`, or, with `allowPath`, end in `/name`.
 */
export function commandNameEnds(surface: Surface, names: readonly string[], allowPath: boolean): number[] {
  const ends: number[] = [];
  for (const [start, end] of commandWords(surface)) {
    if (namesCommand(surface, start, end, names, allowPath)) {
      ends.push(end);
    }
  }
  return ends;
}

function skipShownBlanks(surface: Surface, k: number): number {
  while (shownIs(surface, k, isBlankChar)) {
    k++;
  }
  return k;
}

// Unlike the nested-execution names -- deliberately loose, because a false
// site there only feeds a real recursive re-check of the extracted text, so
// it can only cost extra work, never a missed block -- a text-sink site
// disables masking of what follows it, so a false site here HIDES a rule's
// own operand (round 8, fix 1: `rm -rf grep "$HOME"` wrongly read "grep" as
// an invoked command just because it was preceded by a plain space, the
// same space that separates any two arguments of the real `rm`). A sink
// name must only count as a genuine invocation when it is actually in
// command position: at the very start of the region, or right after a real
// statement separator (`;`, `&`, `|`, `(`, `)`, a backtick, or a newline),
// optionally through a `sudo `/`xargs ` prefix, a shell keyword/builtin that
// introduces a command (`if`/`then`/`else`/`elif`/`do`/`while`/`until`/
// `time`/`nice`/`command`/`env`/`!`/`{` -- round 8 post-review fix: these
// are themselves anchored to a statement separator, so they cannot fabricate
// a fake command position the way an arbitrary preceding space could;
// without them an ordinary `if grep -q "..."; then` or `for f in a b; do
// echo "..."; done` wrongly tripped a rule), or a simple `VAR=value`
// assignment -- never after an ordinary space, which just separates an
// unrelated command's own arguments.

const UNKNOWN = -2;
const NO_MATCH = -1;

interface TextCommandScan {
  surface: Surface;
  /** First masked-view whitespace character at or after each position. */
  nextWhitespace: Int32Array;
  /** Memoized result from a position where command prefixes may still follow. */
  fromPrefix: Int32Array;
  /** Memoized result from a position after an assignment. */
  fromAssignment: Int32Array;
}

/**
 * One step of the text-sink grammar after an assignment has been seen, or
 * once no more command prefixes follow: an assignment (`[A-Za-z_]\w*=`, a
 * value running to the next whitespace character of the masked view, so
 * hidden quoted content is part of it, then blanks) moves on, anything else
 * must be the sink name. Returns the next position, or the final result.
 */
function assignmentStep(scan: TextCommandScan, k: number): { next: number } | { result: number } {
  const { surface } = scan;
  if (shownIs(surface, k, (ch) => ASSIGNMENT_HEAD.test(ch))) {
    let j = k + 1;
    while (shownIs(surface, j, (ch) => ASSIGNMENT_TAIL.test(ch))) {
      j++;
    }
    if (shownIs(surface, j, (ch) => ch === "=")) {
      j = scan.nextWhitespace[j + 1];
      return shownIs(surface, j, isBlankChar) ? { next: skipShownBlanks(surface, j) } : { result: NO_MATCH };
    }
  }
  const end = pathRunEnd(surface, k);
  return { result: namesCommand(surface, k, end, TEXT_SINKS, true) ? end : NO_MATCH };
}

/**
 * Matches a text-sink invocation from statement start `k`: blanks, command
 * prefixes, assignments, then a sink name followed by a blank. Each part
 * must be followed by at least one blank, so the first failing part ends the
 * attempt and the result from a position never depends on how it was
 * reached. That result is memoized, because an assignment value can span
 * later separators and every one of them starts another attempt over the
 * same text; without it a long line of `;A=x A=x` was quadratic.
 */
function textCommandAt(scan: TextCommandScan, k: number): number | null {
  const { surface } = scan;
  const visited: Array<[Int32Array, number]> = [];
  let prefixes = true;
  let result: number;
  k = skipShownBlanks(surface, k);
  for (;;) {
    const memo = prefixes ? scan.fromPrefix : scan.fromAssignment;
    if (memo[k] !== UNKNOWN) {
      result = memo[k];
      break;
    }
    visited.push([memo, k]);
    if (prefixes) {
      const prefix = COMMAND_PREFIXES.find(
        (word) => shownText(surface, k, word) && shownIs(surface, k + word.length, isBlankChar),
      );
      if (prefix === undefined) {
        prefixes = false;
      } else {
        k = skipShownBlanks(surface, k + prefix.length);
      }
      continue;
    }
    const step = assignmentStep(scan, k);
    if ("result" in step) {
      result = step.result;
      break;
    }
    k = step.next;
  }
  for (const [memo, at] of visited) {
    memo[at] = result;
  }
  return result === NO_MATCH ? null : result;
}

/**
 * Ends of the text-sink command names in command position, in source order.
 * Like a global regex search, a statement start inside an earlier match
 * (an assignment value can span a separator) is not tried again.
 */
export function textCommandEnds(surface: Surface): number[] {
  const { chars, hidden } = surface;
  const scan: TextCommandScan = {
    surface,
    nextWhitespace: new Int32Array(chars.length + 1),
    fromPrefix: new Int32Array(chars.length + 1).fill(UNKNOWN),
    fromAssignment: new Int32Array(chars.length + 1).fill(UNKNOWN),
  };
  scan.nextWhitespace[chars.length] = chars.length;
  for (let k = chars.length - 1; k >= 0; k--) {
    scan.nextWhitespace[k] = hidden[k] === 0 && WHITESPACE.test(chars[k]) ? k : scan.nextWhitespace[k + 1];
  }
  const ends: number[] = [];
  let resumeAt = 0;
  for (let s = -1; s < chars.length; s++) {
    if (s >= 0 && (s < resumeAt || !shownIs(surface, s, (ch) => STATEMENT_SEP.has(ch)))) {
      continue;
    }
    const end = textCommandAt(scan, s + 1);
    if (end !== null) {
      ends.push(end);
      resumeAt = end;
    }
  }
  return ends;
}

/** Ends of the text-sink flags, in source order. */
export function textFlagEnds(surface: Surface): number[] {
  const { chars } = surface;
  const ends: number[] = [];
  for (let p = 0; p < chars.length; p++) {
    if (!shownIs(surface, p, (ch) => ch === "-")) {
      continue;
    }
    if (p > 0 && !shownIs(surface, p - 1, isBlankChar)) {
      continue;
    }
    let end = p + 1;
    while (shownIs(surface, end, (ch) => FLAG_LETTER.test(ch))) {
      end++;
    }
    if (!(end > p + 1 && chars[end - 1] === "m")) {
      const word = TEXT_FLAG_WORDS.find((flag) => shownText(surface, p, flag));
      end = word === undefined ? -1 : p + word.length;
    }
    if (end >= 0 && shownIs(surface, end, (ch) => FLAG_FOLLOWER.has(ch))) {
      ends.push(end);
      p = end - 1;
    }
  }
  return ends;
}
