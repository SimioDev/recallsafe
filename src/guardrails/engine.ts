import type { Rule } from "./rules.js";

/**
 * Quote masking (scanRegion below, formerly maskQuotedSpans).
 *
 * Replaces the CONTENTS of every properly paired "..." or '...' quoted span
 * with a neutral placeholder character, one per original character
 * (preserving the quote delimiters themselves and the overall string
 * length/positions so any position-sensitive rule pattern, e.g. `[^&;|]*`
 * clause scoping, still works correctly against the masked string's
 * structure).
 *
 * This replaces TWO prior, broken approaches:
 *
 * 1. A `(?<!"[^"]*)(?<!'[^']*)` negative-lookbehind prepended to every rule
 *    pattern, which only checked "is there an unpaired quote character
 *    somewhere behind this position" — it did not track quote parity. As
 *    soon as ANY quote character appeared anywhere earlier in the command,
 *    that lookbehind failed for every position after it, not just inside
 *    the quoted span, silently disabling guardrails for the rest of the
 *    entire command line (e.g. `git commit -m "wip" && rm -rf /` was
 *    wrongly allowed in full).
 *
 * 2. Two independent regex passes, one for `"..."` spans and one for
 *    `'...'` spans, each blind to the other's quote type. A stray quote
 *    char of one type sitting inside an already-open span of the other
 *    type could pair up with a later, genuinely separate span of its own
 *    type — masking away everything in between, including real unquoted
 *    destructive text (e.g. `echo 'x"' && rm -rf / && echo "y"`: the
 *    stray `"` inside the single-quoted `'x"'` paired with the later
 *    `"y"`, masking out `rm -rf /` entirely).
 *
 * A single forward scan with one mutual-exclusion state machine — exactly
 * how a real shell tracks quoting — makes this class of cross-type
 * confusion structurally impossible: there is only ever one active quote
 * state (none / inDouble / inSingle) at a time, so a `'` encountered while
 * already inside a double-quoted span is just masked content, never a
 * second, independently-paired delimiter (and symmetrically for a `"`
 * while inside a single-quoted span).
 *
 * Unterminated quote at end-of-string: the trailing span (from its opening
 * delimiter to end-of-string) is left masked, exactly like any properly
 * paired quoted span — it is NOT reverted back to unmasked/visible text.
 *
 * Masking that tail is unconditionally safe, for two independent reasons:
 *
 * 1. It can never make a positive-match rule (e.g. RM_RF_ROOT,
 *    TERRAFORM_DESTROY) miss a destructive command. Masking only hides
 *    characters from the point the quote opens onward; anything upstream
 *    of that point was already visible and already matched (or didn't)
 *    before the quote ever started, so it's unaffected.
 *
 * 2. It can never cause a negative-lookahead EXCLUSION clause (e.g.
 *    `NOT_DRY_RUN_CLIENT_IN_STATEMENT` in rules.ts) to wrongly suppress a
 *    rule. If the excluding text (`--dry-run=client`) only appears inside
 *    the unterminated span, masking it away means the exclusion correctly
 *    keeps failing to find it, so the rule stays active. Reverting to
 *    unmasked text was the actual bug here: it could expose
 *    `--dry-run=client` as quoted content that was never a real flag,
 *    causing the exclusion to wrongly fire and a genuinely destructive
 *    command (e.g. `kubectl delete pod foo -l 'x=--dry-run=client`, with
 *    no closing quote) to be silently allowed.
 *
 * Backslash escapes (round 4): the state machine originally had no notion
 * of `\`, so a lone escaped quote outside any span (`echo \" && rm -rf /`)
 * was misread as OPENING a double-quoted span. With no closing `"` the
 * unterminated-span rule above then masked the rest of the line, swallowing
 * the real destructive command. In bash, `\"` outside quotes is just a
 * literal `"` character and starts no quoted region.
 *
 * The scan now mirrors bash for the cases that matter here:
 *
 * - state none or double: `\` plus the next character are consumed as one
 *   unit and that next character never toggles quote state. Inside double
 *   both are masked like any other span content; in none they stay visible.
 *   Bash only treats `\` as special inside double quotes before `$`, `` ` ``,
 *   `"`, `\` or newline, but for every other character consuming the pair
 *   changes nothing about quote state, so the simplification is exact for
 *   our purposes.
 * - state single: `\` has no meaning in bash and is masked as ordinary
 *   content, so `'a\'` still closes at the second `'`.
 * - a trailing `\` with nothing after it is an ordinary character.
 *
 * Safe direction: the only risk is our scan deciding text is quoted when
 * bash would execute it, since masked text cannot trigger a positive rule.
 * Recognising `\"`/`\'` outside quotes strictly REDUCES masking versus the
 * old behaviour, so it can only expose more text to the rules. Inside a
 * double-quoted span, `\"` keeps the span open exactly as bash does, so the
 * text it keeps masked is text bash itself treats as a literal string
 * argument, not an executed command.
 *
 * Round 4 claimed the remaining divergences (notably `$'...'`) could only
 * over-block. That was wrong, see round 5.
 *
 * Round 5: three more live bypasses, all from grammar the scan did not model.
 *
 * A. ANSI-C `$'...'` quoting. Inside `$'...'`, unlike `'...'`, `\` escapes
 *    the next character, so `$'\''` is ONE quoted span containing a literal
 *    `'`. The old scan saw `$` as a plain character, opened an ordinary
 *    single-quoted span at `'`, closed it at the escaped `\'`, and the
 *    final `'` then opened an unterminated span that masked the rest of the
 *    line (`echo $'\'' && rm -rf /` was allowed). Fix: a fourth state,
 *    `ansiC`, entered on `$'` in state none only (inside double quotes `$'`
 *    is literal text, verified with bash). In `ansiC`, `\` consumes the next
 *    character and only an unescaped `'` closes. The escape semantics
 *    (`\n` -> newline, ...) are not simulated; only span boundaries matter.
 *
 * B. Comments and heredoc bodies. Neither was modelled, so a stray quote in
 *    `# don't` or in a heredoc body opened a span that swallowed the real
 *    command on a later line.
 *    - Comments: in state none, `#` at the start of a word runs to the end
 *      of the line and is masked; quote characters inside it never change
 *      state. "Start of a word" means at the start of the region or right
 *      after an UNESCAPED blank, newline or operator character
 *      (`; & | ( ) < >`). Verified with bash: `echo hi;# x` and `echo hi|#x`
 *      are comments, `echo a#b` and `echo \ #x` are not (the escaped space
 *      is part of the word).
 *    - Heredocs: in state none, `<<WORD` / `<<-WORD` (but not the `<<<`
 *      here-string, and not inside arithmetic `$((...))` / `((...))`, where
 *      `<<` is a shift) queues a body. The rest of the operator's line is
 *      still scanned normally (bash runs `cat <<EOF && rm -rf /`). At the
 *      next newline every queued body is consumed in order: lines up to and
 *      including one equal to the delimiter (leading tabs stripped for
 *      `<<-`) are masked and never affect quote state. With no terminator
 *      the body runs to end of input, as in bash, which then executes
 *      nothing after it. The delimiter is read as a shell word with quote
 *      removal, so `<<"EOF"`, `<<'EOF'` and `<<E"O"F` all end at `EOF`.
 *      Unlike the task model this round was given, an UNQUOTED delimiter
 *      does not make the body inert: bash performs command substitution in
 *      it (verified: `cat <<EOF` / `$(echo RAN)` / `EOF` prints `RAN`). So
 *      for unquoted delimiters `$(...)` and backticks in the body are
 *      collected for the nested check below; for quoted delimiters they are
 *      not (bash leaves them literal).
 *
 * C. Nested execution was never checked. Bash executes `$(...)`, backticks,
 *    the string after `bash -c` / `sh -c`, and the arguments of `eval`,
 *    even when they sit inside double quotes, where masking hid them. This
 *    is not a quoting problem and is not solved with more quote states:
 *    `checkCommand` now also extracts that content and checks it
 *    recursively with the same rules, returning the inner rule's message.
 *    - `$(...)` is found by the same scanner running in a nested region that
 *      stops at the first unmatched `)`, so parens inside quotes, comments
 *      or nested `$(...)` do not end it early. Backticks end at the next
 *      unescaped backtick (they do not nest), and `\\`, `` \` ``, `\$` are
 *      unescaped before the content is checked. Content inside single
 *      quotes, `$'...'`, comments and quoted heredocs is not extracted,
 *      because bash does not execute it.
 *    - `bash|sh|zsh|dash|ksh|ash` (optionally with a path) followed by an
 *      option cluster containing `c` takes the next non-option word as a
 *      command string; `-o`/`-O` consume their argument. `eval` takes all
 *      following words up to an operator, joined by spaces. The command
 *      name must be visible in the masked string, so `"bash -c ..."` inside
 *      a commit message is not treated as executed.
 *    - Each nesting level re-runs the full check. Recursion stops at
 *      MAX_NESTING_DEPTH (fail open beyond it), and the scanner stops
 *      descending at MAX_SCAN_DEPTH, so pathological input stays bounded.
 *
 * Round 6 (re-review of round 5): the masking philosophy itself was
 * backwards, the recursive check could be made exponentially slow, and two
 * rule-level gaps were still open.
 *
 * D. Masking hid a rule's OWN operand. Masking exists for one reason: a
 *    destructive-looking phrase that is inert DATA of an unrelated command
 *    (`git commit -m "terraform destroy docs"`) must not match. Masking
 *    every quoted span everywhere also hid normally quoted operands of the
 *    destructive command itself, so `rm -rf "$HOME"`, `rm -rf "/"` and
 *    `git push -f origin 'master'` were allowed. Fix: each check now
 *    builds two views of the command and a rule fires if it matches EITHER.
 *    - masked: exactly the rounds 1-5 output (every quoted span, comment
 *      and heredoc body masked). Keeping it means no command blocked
 *      before can be allowed now, and it is the view in which exclusion
 *      clauses (`--dry-run=client`) can only be satisfied by unquoted text.
 *    - revealed: comments and heredoc bodies masked, quote delimiters
 *      removed (`rm -rf "/"` reads `rm -rf /`, like bash quote removal),
 *      quoted contents visible EXCEPT the arguments of known pure-text
 *      sinks, which are masked: every word of `echo`, `printf`, `grep`,
 *      `egrep`, `fgrep`, `rg`, `sed`, `awk`/`gawk`/`mawk`/`nawk` up to the
 *      next operator or newline, and the single word after `-m` (and
 *      short clusters ending in `m`, e.g. `-am`), `--message`, `--title`,
 *      `--body`. Sinks are located in the masked view, so a sink name that
 *      is itself inside a quoted string is not a sink. A sink can only make
 *      the revealed view as blind as the masked one, never blinder, so a
 *      wrong sink costs coverage gained this round, not earlier coverage.
 *    Known residual gap: a quoted keyword combined with a quoted fake
 *    exclusion (`kubectl "delete" pod x -l 'a=--dry-run=client'`) is
 *    allowed, because the masked view hides the verb and the revealed view
 *    sees the exclusion. `sed`/`awk` can execute commands (`e`, `system()`)
 *    but were never inspected before either; they are sinks to avoid new
 *    false positives on edits of SQL/kubectl text.
 *
 * E. Exponential recursion. Each `eval` extracts everything after it,
 *    including the later `eval`s, so a chain of N evals re-checked the same
 *    suffixes combinatorially (24 evals took over 6 s; around 32 would pass
 *    Claude Code's 60 s hook timeout, and a timed-out hook does not block).
 *    Fix: a per-call Budget shared by the whole recursion. Each distinct
 *    string is checked once per depth at most (a string already checked at
 *    a shallower or equal depth is skipped: it was explored at least as
 *    deeply and found clean), and total work (characters scanned plus
 *    characters read by the extractors) is capped at MAX_WORK_CHARS with
 *    at most MAX_CHECKS checks. Exhausting the budget BLOCKS (fail closed)
 *    with BUDGET_EXHAUSTED_MESSAGE. The depth limits above are unchanged.
 *    The rule regexes themselves are still quadratic on a single very long
 *    statement with no separators (for example 90 KB of `rm ` takes about
 *    2.5 s); that predates this round and is not bounded by the budget.
 *
 * F. More nested-execution argument shapes. Real SQL is passed as a quoted
 *    argument, so DROP_TABLE_OR_DATABASE never saw it. The extractors now
 *    also take `psql -c/--command`, `mysql`/`mariadb -e/--execute` (also
 *    attached `-cSQL`, `--command=SQL` and clusters such as `-Be`),
 *    `su ... -c/--command`, and the remote command of `ssh [options] host
 *    command...` (every word after the host joined by spaces, which is what
 *    ssh sends to the remote shell; options that take an argument are
 *    skipped). `psql -f` is a file and is not read.
 *
 * Rule-level fixes in rules.ts the same round: RM_RF_ROOT's target may now
 * be followed by `; & | ( ) < >` (`rm -rf /;`, `(rm -rf /)`), and the
 * `[^&;|]` statement scoping also stops at a newline, so a `--dry-run=client`
 * on a later line no longer exempts an earlier `kubectl delete`.
 *
 * Known gaps that remain (see README "What the guardrails are not"): text
 * piped or redirected into a shell (`echo ... | sh`, `bash <<'EOF'`,
 * `bash <<< ...`), `xargs`/`find -exec` argument assembly, `source`/`.` of
 * a file, the arithmetic-expansion fallback (`"$((cmd) )"`), quoted command
 * names (`"bash" -c ...`), and a bare `)` from a `case` pattern ending a
 * `$(...)` scan early.
 *
 * Round 7 (numbered Round 8 in the project's own round count, which started
 * one ahead of this docstring's: see the numbering note in round 6's commit
 * history). Two text-sink bugs in the round 6 masking redesign itself, plus
 * one more `rules.ts` target-boundary gap, all found live by the external
 * reviewer who verified every one of rounds 1-6:
 *
 * G. `TEXT_COMMAND` (the sink-name anchor the revealed view uses to decide
 *    whether `echo`/`grep`/`sed`/... is genuinely invoked, so it should mask
 *    what follows) matched the sink NAME preceded by ANY whitespace,
 *    anywhere in the command -- not only when the name was actually in
 *    command position. `rm -rf grep "$HOME"` is bash deleting `./grep` AND
 *    `$HOME` (two separate `rm` targets); the word "grep" there is just the
 *    first target, never invoked, but the old anchor still recognised it as
 *    a sink because it was preceded by an ordinary space, and masked the
 *    quoted `$HOME` right after it in the revealed view too, hiding the real
 *    target from RM_RF_ROOT. Fix: a separate, stricter anchor for
 *    `TEXT_COMMAND` only (`SHELL_NAME`/`EVAL_NAME`/`PSQL_NAME`/`MYSQL_NAME`/
 *    `SU_NAME`/`SSH_NAME` keep the old loose `COMMAND_START`, deliberately --
 *    a false match there only triggers a real recursive re-check of the
 *    extracted text, so it can only cost extra work, never hide an operand;
 *    `sudo sh -o errexit -c '...'` depends on exactly this looseness and
 *    must keep matching). The sink name now only counts as invoked at the
 *    start of the region or right after a genuine statement separator (`;`,
 *    `&`, `|`, `(`, `)`, a backtick, or a newline), optionally through a
 *    `sudo `/`xargs ` prefix or a simple `VAR=value` assignment. Also added:
 *    `-t`/`-k`/`--grep`/`--testNamePattern` alongside the existing
 *    `-m`/`--message`/`--title`/`--body` sink flags, so running RecallSafe's
 *    own suite with a name filter (`npm run test -- -t "blocks rm -rf /"`)
 *    does not trip on its own test titles.
 *
 * H. The revealed view strips quote delimiters to expose a rule's own
 *    quoted operand (round 6, finding D), but a `;`/`&`/`|`/newline/`(`/`)`/
 *    `<`/`>` character that only existed as quoted DATA becomes, once
 *    unquoted, indistinguishable from a real one -- and a rule's own
 *    `[^&;|\n]*`-style clause-scoping lookahead then stops there, short of
 *    the rule's real operand further along (`rm -rf ";" "$HOME"` read as two
 *    statements, hiding `$HOME`). Fix: `neutralizeRevealSeparator` replaces
 *    exactly those characters with an inert placeholder (`_`) in the
 *    revealed view ONLY, and only when they originate from inside a quoted
 *    span (single, double or ANSI-C) -- every other character in the span
 *    still reveals normally. This is additive to the round 6 reveal
 *    mechanism, not a re-mask: it cannot hide anything that was genuinely
 *    unquoted, so `rm -rf "$HOME"` (no embedded separator characters) is
 *    unaffected.
 *
 * Rule-level fix in rules.ts the same round: RM_RF_TARGET was inconsistently
 * narrow -- `/home` and `~/` (no trailing glob) already blocked, but
 * `${HOME}`, `$HOME/`, `$HOME/*`, `~/*`, `~/.*` and `/usr/` (trailing slash)
 * did not, even fully unquoted. Widened to match a trailing `/` and/or `*`
 * glob (optionally preceded by a `.` for dotfile globs) on the existing
 * alternatives; a deeper path (`/usr/local/`, `~/Documents/`) is still
 * deliberately not matched, same boundary `/home` already had.
 */
const MASK = "x";
const MAX_NESTING_DEPTH = 8;
const MAX_SCAN_DEPTH = 64;
const OPERATOR_CHARS = new Set([";", "&", "|", "(", ")", "<", ">"]);
const ANSI_C_ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r" };

type Mode = "top" | "paren" | "arith";
type QuoteState = "none" | "double" | "single" | "ansiC";

interface ScanContext {
  chars: string[];
  out: string[];
  rev: string[];
}

interface PendingHeredoc {
  delim: string;
  stripTabs: boolean;
  expand: boolean;
}

function isBlank(ch: string | undefined): boolean {
  return ch === " " || ch === "\t";
}

function isWordBreak(ch: string | undefined): boolean {
  return ch === undefined || isBlank(ch) || ch === "\n" || OPERATOR_CHARS.has(ch);
}

function maskRange(out: string[], from: number, to: number, keepNewlines: boolean): void {
  for (let k = from; k < to; k++) {
    if (!(keepNewlines && out[k] === "\n")) {
      out[k] = MASK;
    }
  }
}

/** Hides text bash never runs (comments, heredoc bodies) from both views. */
function hideRange(ctx: ScanContext, from: number, to: number): void {
  maskRange(ctx.out, from, to, true);
  maskRange(ctx.rev, from, to, true);
}

// Round 8, fix 2: quote removal in the revealed view (see scanRegion below)
// exposes a quoted span's contents as plain text, including any `;`/`&`/`|`
// /newline/`(`/`)`/`<`/`>` character the span happens to contain. Such a
// character was only ever quoted DATA -- bash never treats it as a real
// statement separator -- but once unquoted it sits in the revealed string
// exactly like a genuine one, and a rule's own `[^&;|\n]*`-style clause
// scoping then stops there, short of the rule's real operand further along
// (`rm -rf ";" "$HOME"` read as two statements, "rm -rf ;" and "$HOME",
// hiding the real target). Neutralizing these specific characters to an
// inert placeholder wherever they originate from inside a quoted span --
// and only there, every other character still reveals normally -- keeps the
// clause open through to the real operand without reintroducing the
// masking this view exists to avoid.
//
// Round 8 post-review fix: the placeholder must not be a word character.
// "_" matches `\w`, so a keyword immediately adjacent to a neutralized
// separator (e.g. `"a;terraform destroy"` -> `a_terraform destroy`) could
// still satisfy a rule's `\b` boundary as if the separator were real word
// content, reopening exactly the bypass this fix exists to close (confirmed
// live: wrapper commands like `script -c "cd infra;terraform destroy
// -auto-approve"` or `tmux new-session "cd repo;git push --force origin
// main"` slipped through with "_" and correctly block with " ").
const REVEAL_SEPARATOR_NEUTRAL = " ";
const REVEAL_SEPARATOR_CHARS = new Set([";", "&", "|", "\n", "(", ")", "<", ">"]);

function neutralizeRevealSeparator(ctx: ScanContext, i: number): void {
  if (REVEAL_SEPARATOR_CHARS.has(ctx.chars[i])) {
    ctx.rev[i] = REVEAL_SEPARATOR_NEUTRAL;
  }
}

function skipBalancedParens(chars: string[], i: number, limit: number): number {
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

function readWord(
  chars: string[],
  i: number,
  limit: number,
  ranges?: Array<[number, number]>,
): { value: string; end: number; quoted: boolean } {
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

function scanArithmetic(
  ctx: ScanContext,
  bodyStart: number,
  limit: number,
  nested: string[],
  depth: number,
): number {
  const close = scanRegion(ctx, bodyStart, limit, "arith", nested, depth + 1);
  return close + 1 < limit && ctx.chars[close + 1] === ")" ? close + 1 : close;
}

/** `i` is at the `$` of `$(`. Returns the index of the closing `)` (or limit). */
function scanSubstitution(
  ctx: ScanContext,
  i: number,
  limit: number,
  nested: string[],
  depth: number,
): number {
  if (depth >= MAX_SCAN_DEPTH) {
    return i + 1;
  }
  if (ctx.chars[i + 2] === "(") {
    return scanArithmetic(ctx, i + 3, limit, nested, depth);
  }
  const close = scanRegion(ctx, i + 2, limit, "paren", [], depth + 1);
  nested.push(ctx.chars.slice(i + 2, close).join(""));
  return close;
}

/** `i` is at the opening backtick. Returns the index of the closing one (or limit). */
function scanBackticks(
  ctx: ScanContext,
  i: number,
  limit: number,
  nested: string[],
  maskInner: boolean,
  depth: number,
): number {
  let j = i + 1;
  while (j < limit && ctx.chars[j] !== "`") {
    j += ctx.chars[j] === "\\" ? 2 : 1;
  }
  const close = Math.min(j, limit);
  nested.push(ctx.chars.slice(i + 1, close).join("").replace(/\\([\\`$])/g, "$1"));
  if (!maskInner && depth < MAX_SCAN_DEPTH) {
    scanRegion(ctx, i + 1, close, "top", [], depth + 1);
  }
  return close;
}

function collectSubstitutions(
  ctx: ScanContext,
  from: number,
  to: number,
  nested: string[],
  depth: number,
): void {
  for (let i = from; i < to; i++) {
    const ch = ctx.chars[i];
    if (ch === "\\") {
      i++;
    } else if (ch === "$" && ctx.chars[i + 1] === "(") {
      i = scanSubstitution(ctx, i, to, nested, depth);
    } else if (ch === "`") {
      i = scanBackticks(ctx, i, to, nested, true, depth);
    }
  }
}

/** `p` is the first character after the newline. Returns the first index after the last body. */
function consumeHeredocBodies(
  ctx: ScanContext,
  p: number,
  limit: number,
  pending: PendingHeredoc[],
  nested: string[],
  depth: number,
): number {
  for (const doc of pending) {
    const bodyStart = p;
    let bodyEnd = limit;
    while (p < limit) {
      let lineEnd = p;
      while (lineEnd < limit && ctx.chars[lineEnd] !== "\n") {
        lineEnd++;
      }
      let line = ctx.chars.slice(p, lineEnd).join("");
      if (doc.stripTabs) {
        line = line.replace(/^\t+/, "");
      }
      const isTerminator = line === doc.delim;
      if (isTerminator) {
        bodyEnd = p;
      }
      hideRange(ctx, p, lineEnd);
      p = lineEnd < limit ? lineEnd + 1 : limit;
      if (isTerminator) {
        break;
      }
    }
    if (doc.expand) {
      collectSubstitutions(ctx, bodyStart, bodyEnd, nested, depth);
    }
  }
  return p;
}

/**
 * Scans chars[start, limit) and masks, in ctx.out, everything bash would not
 * run as part of this command line. In "paren"/"arith" mode it returns the
 * index of the first unmatched `)`; otherwise it returns limit.
 */
function scanRegion(
  ctx: ScanContext,
  start: number,
  limit: number,
  mode: Mode,
  nested: string[],
  depth: number,
): number {
  const { chars, out, rev } = ctx;
  const pending: PendingHeredoc[] = [];
  let state: QuoteState = "none";
  let wordStart = true;
  let parenDepth = 0;

  for (let i = start; i < limit; i++) {
    const ch = chars[i];
    const next = i + 1 < limit ? chars[i + 1] : undefined;

    if (state === "single") {
      if (ch === "'") {
        state = "none";
        rev[i] = "";
      } else {
        out[i] = MASK;
        neutralizeRevealSeparator(ctx, i);
      }
      continue;
    }

    if (state === "ansiC" || state === "double") {
      if (ch === "\\" && next !== undefined) {
        out[i] = MASK;
        out[i + 1] = MASK;
        neutralizeRevealSeparator(ctx, i + 1);
        i++;
        continue;
      }
      if (state === "ansiC") {
        if (ch === "'") {
          state = "none";
          rev[i] = "";
        } else {
          out[i] = MASK;
          neutralizeRevealSeparator(ctx, i);
        }
        continue;
      }
      if (ch === '"') {
        state = "none";
        rev[i] = "";
      } else if (ch === "$" && next === "(") {
        const end = scanSubstitution(ctx, i, limit, nested, depth);
        maskRange(out, i, Math.min(end + 1, limit), false);
        i = end;
      } else if (ch === "`") {
        const end = scanBackticks(ctx, i, limit, nested, true, depth);
        maskRange(out, i, Math.min(end + 1, limit), false);
        i = end;
      } else {
        out[i] = MASK;
        neutralizeRevealSeparator(ctx, i);
      }
      continue;
    }

    if (ch === "\\" && next !== undefined) {
      if (next !== "\n") {
        wordStart = false;
      }
      i++;
      continue;
    }

    if (ch === "\n") {
      if (pending.length > 0) {
        i = consumeHeredocBodies(ctx, i + 1, limit, pending, nested, depth) - 1;
        pending.length = 0;
      }
      wordStart = true;
      continue;
    }

    if (isBlank(ch)) {
      wordStart = true;
      continue;
    }

    if (ch === "#" && wordStart && mode !== "arith") {
      let j = i;
      while (j < limit && chars[j] !== "\n") {
        j++;
      }
      hideRange(ctx, i, j);
      i = j - 1;
      continue;
    }

    if (ch === "'") {
      state = "single";
      rev[i] = "";
    } else if (ch === '"') {
      state = "double";
      rev[i] = "";
    } else if (ch === "$" && next === "'") {
      state = "ansiC";
      rev[i] = "";
      rev[i + 1] = "";
      i++;
    } else if (ch === "$" && next === "(") {
      i = scanSubstitution(ctx, i, limit, nested, depth);
    } else if (ch === "`") {
      i = scanBackticks(ctx, i, limit, nested, false, depth);
    } else if (ch === "(" && next === "(" && wordStart && mode !== "arith" && depth < MAX_SCAN_DEPTH) {
      i = scanArithmetic(ctx, i + 2, limit, nested, depth);
    } else if (ch === "<" && next === "<" && mode !== "arith") {
      if (chars[i + 2] === "<") {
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
        i = word.end - 1;
      } else {
        i++;
        wordStart = true;
        continue;
      }
    } else if (mode !== "top" && ch === "(") {
      parenDepth++;
      wordStart = true;
      continue;
    } else if (mode !== "top" && ch === ")") {
      if (parenDepth === 0) {
        return i;
      }
      parenDepth--;
      wordStart = true;
      continue;
    } else {
      wordStart = OPERATOR_CHARS.has(ch);
      continue;
    }
    wordStart = false;
  }

  return limit;
}

const COMMAND_START = String.raw`(?:^|[\s;&|()\`])(?:[\w.\/-]*\/)?`;
const SHELL_NAME = String.raw`${COMMAND_START}(?:bash|sh|zsh|dash|ksh|ash)(?=[ \t])`;
const EVAL_NAME = String.raw`(?:^|[\s;&|()\`])eval(?=[ \t])`;
const PSQL_NAME = String.raw`${COMMAND_START}psql(?=[ \t])`;
const MYSQL_NAME = String.raw`${COMMAND_START}(?:mysql|mariadb)(?=[ \t])`;
const SU_NAME = String.raw`${COMMAND_START}su(?=[ \t])`;
const SSH_NAME = String.raw`${COMMAND_START}ssh(?=[ \t])`;
const SSH_OPTIONS_WITH_ARGUMENT = "BbcDEeFIiJLlmOoPpQRSWw";

// Unlike COMMAND_START above -- deliberately loose, because a false match
// there only feeds a real recursive re-check of the extracted text, so it
// can only cost extra work, never a missed block -- a TEXT_COMMAND match
// disables masking of what follows it, so a false match here HIDES a rule's
// own operand (round 8, fix 1: `rm -rf grep "$HOME"` wrongly read "grep" as
// an invoked command just because it was preceded by a plain space, the
// same space that separates any two arguments of the real `rm`). A sink
// name must only count as a genuine invocation when it is actually in
// command position: at the very start of the region, or right after a real
// statement separator (`;`, `&`, `|`, `(`, `)`, a backtick, or a newline),
// optionally through a `sudo `/`xargs ` prefix, a shell keyword/builtin that
// introduces a command (`if`/`then`/`else`/`elif`/`do`/`while`/`until`/
// `time`/`nice`/`command`/`env`/`!`/`{` -- round 8 post-review fix: these
// are themselves anchored to STATEMENT_SEP, so they cannot fabricate a fake
// command position the way an arbitrary preceding space could; without them
// an ordinary `if grep -q "..."; then` or `for f in a b; do echo "..."; done`
// wrongly tripped a rule), or a simple `VAR=value` assignment -- never after
// an ordinary space, which just separates an unrelated command's own
// arguments.
const STATEMENT_SEP = String.raw`(?:^|[;&|()\`]|\n)`;
const TEXT_COMMAND_START = String.raw`${STATEMENT_SEP}[ \t]*(?:(?:sudo|xargs|if|then|else|elif|do|while|until|time|nice|command|env|!|\{)[ \t]+)*(?:[A-Za-z_]\w*=\S*[ \t]+)*(?:[\w.\/-]*\/)?`;
const TEXT_COMMAND = String.raw`${TEXT_COMMAND_START}(?:echo|printf|grep|egrep|fgrep|rg|sed|awk|gawk|mawk|nawk)(?=[ \t])`;
// `-t`/`--testNamePattern`/`-k`/`--grep` (round 8, optional fix): test
// runners' own name-filter flags, so re-running RecallSafe's suite with
// `npm run test -- -t "blocks rm -rf /"` does not trip on its own test
// titles.
const TEXT_FLAG = String.raw`(?:^|[ \t])(?:-[a-zA-Z]*m|-t|-k|--message|--title|--body|--grep|--testNamePattern)(?=[ \t=]|["'$])`;

const MAX_CHECKS = 1000;
const MAX_WORK_CHARS = 2_000_000;
export const BUDGET_EXHAUSTED_MESSAGE =
  "Command blocked: it is too large or too deeply nested for the guardrail scanner to check within its work budget. Split it into smaller commands.";

interface Budget {
  checks: number;
  work: number;
  seen: Map<string, number>;
}

interface Extraction {
  values: string[];
  end: number;
}

function spend(budget: Budget, amount: number): boolean {
  budget.work += amount;
  return budget.work <= MAX_WORK_CHARS;
}

function nextWord(chars: string[], i: number): { value: string; end: number } | null {
  while (i < chars.length && isBlank(chars[i])) {
    i++;
  }
  const word = readWord(chars, i, chars.length);
  return word.end > i ? word : null;
}

function shellCommandStringAfter(chars: string[], i: number): Extraction {
  let sawC = false;
  for (;;) {
    const word = nextWord(chars, i);
    if (!word) {
      return { values: [], end: i };
    }
    i = word.end;
    const value = word.value;
    if (value.startsWith("--")) {
      continue;
    }
    if (/^[-+]/.test(value) && value.length > 1) {
      if (value.slice(1).includes("c")) {
        sawC = true;
      }
      if (/^[-+][oO]$/.test(value)) {
        const arg = nextWord(chars, i);
        if (arg) {
          i = arg.end;
        }
      }
      continue;
    }
    return { values: sawC ? [value] : [], end: i };
  }
}

function wordsUntilOperator(chars: string[], i: number): { words: string[]; end: number } {
  const words: string[] = [];
  for (;;) {
    const word = nextWord(chars, i);
    if (!word) {
      return { words, end: i };
    }
    words.push(word.value);
    i = word.end;
  }
}

function evalArgumentsAfter(chars: string[], i: number): Extraction {
  const { words, end } = wordsUntilOperator(chars, i);
  return { values: words.length > 0 ? [words.join(" ")] : [], end };
}

/** Values of `-X value`, `-Xvalue`, `--long value` and `--long=value` up to the next operator. */
function optionValuesAfter(chars: string[], i: number, short: string, long: string): Extraction {
  const values: string[] = [];
  const cluster = new RegExp(`^-[a-zA-Z]*${short}$`);
  for (;;) {
    const word = nextWord(chars, i);
    if (!word) {
      return { values, end: i };
    }
    i = word.end;
    const value = word.value;
    if (value === `--${long}` || cluster.test(value)) {
      const arg = nextWord(chars, i);
      if (arg) {
        values.push(arg.value);
        i = arg.end;
      }
    } else if (value.startsWith(`--${long}=`)) {
      values.push(value.slice(long.length + 3));
    } else if (value.startsWith(`-${short}`) && value.length > 2) {
      values.push(value.slice(2));
    }
  }
}

/** `ssh [options] host command...`: the remote command is every word after the host, joined. */
function sshRemoteCommandAfter(chars: string[], i: number): Extraction {
  const words: string[] = [];
  let sawHost = false;
  for (;;) {
    const word = nextWord(chars, i);
    if (!word) {
      break;
    }
    i = word.end;
    const value = word.value;
    if (sawHost) {
      words.push(value);
    } else if (value === "--") {
      continue;
    } else if (value.startsWith("-") && value.length > 1) {
      for (let k = 1; k < value.length; k++) {
        if (SSH_OPTIONS_WITH_ARGUMENT.includes(value[k])) {
          if (k === value.length - 1) {
            const arg = nextWord(chars, i);
            if (arg) {
              i = arg.end;
            }
          }
          break;
        }
      }
    } else {
      sawHost = true;
    }
  }
  return { values: words.length > 0 ? [words.join(" ")] : [], end: i };
}

const EXTRACTORS: Array<[string, (chars: string[], i: number) => Extraction]> = [
  [SHELL_NAME, shellCommandStringAfter],
  [EVAL_NAME, evalArgumentsAfter],
  [PSQL_NAME, (chars, i) => optionValuesAfter(chars, i, "c", "command")],
  [MYSQL_NAME, (chars, i) => optionValuesAfter(chars, i, "e", "execute")],
  [SU_NAME, (chars, i) => optionValuesAfter(chars, i, "c", "command")],
  [SSH_NAME, sshRemoteCommandAfter],
];

/**
 * Masks, in the revealed view only, the quoted parts of the word starting at
 * or after `i`. Returns the end of that word, or null if there is none
 * before the next operator, newline or comment.
 */
function maskQuotedWord(ctx: ScanContext, i: number): number | null {
  const { chars, rev } = ctx;
  while (i < chars.length && isBlank(chars[i])) {
    i++;
  }
  if (i >= chars.length || isWordBreak(chars[i]) || chars[i] === "#") {
    return null;
  }
  const ranges: Array<[number, number]> = [];
  const word = readWord(chars, i, chars.length, ranges);
  for (const [from, to] of ranges) {
    maskRange(rev, from, to, false);
  }
  return word.end > i ? word.end : null;
}

function maskTextSinks(ctx: ScanContext, masked: string, codePointAt: number[]): void {
  let walkedUpTo = -1;
  for (const match of masked.matchAll(new RegExp(TEXT_COMMAND, "g"))) {
    let i = codePointAt[match.index + match[0].length];
    if (i < walkedUpTo) {
      continue;
    }
    for (let end = maskQuotedWord(ctx, i); end !== null; end = maskQuotedWord(ctx, i)) {
      i = end;
    }
    walkedUpTo = i;
  }
  for (const match of masked.matchAll(new RegExp(TEXT_FLAG, "g"))) {
    let i = codePointAt[match.index + match[0].length];
    if (ctx.chars[i] === "=") {
      i++;
    }
    maskQuotedWord(ctx, i);
  }
}

interface Analysis {
  masked: string;
  revealed: string;
  nested: string[];
  exhausted: boolean;
}

function analyzeCommand(command: string, budget: Budget): Analysis {
  const chars = [...command];
  const ctx: ScanContext = { chars, out: chars.slice(), rev: chars.slice() };
  const scanned: string[] = [];
  scanRegion(ctx, 0, chars.length, "top", scanned, 0);
  const masked = ctx.out.join("");

  // Regex match indices are UTF-16 offsets; map them to code-point indices.
  const codePointAt: number[] = [];
  let unit = 0;
  for (let k = 0; k < ctx.out.length; k++) {
    codePointAt[unit] = k;
    unit += ctx.out[k].length;
  }
  codePointAt[unit] = ctx.out.length;

  maskTextSinks(ctx, masked, codePointAt);
  const revealed = ctx.rev.join("");

  const nested = new Set(scanned);
  let exhausted = false;
  outer: for (const [name, extract] of EXTRACTORS) {
    for (const match of masked.matchAll(new RegExp(name, "g"))) {
      const start = codePointAt[match.index + match[0].length];
      const { values, end } = extract(chars, start);
      if (!spend(budget, end - start)) {
        exhausted = true;
        break outer;
      }
      for (const value of values) {
        nested.add(value);
      }
    }
  }

  return { masked, revealed, nested: [...nested], exhausted };
}

function checkAtDepth(
  rules: RegExp[],
  messages: string[],
  command: string,
  depth: number,
  budget: Budget,
): string | null {
  const seenAt = budget.seen.get(command);
  if (seenAt !== undefined && seenAt <= depth) {
    return null;
  }
  budget.seen.set(command, depth);
  budget.checks++;
  if (budget.checks > MAX_CHECKS || !spend(budget, command.length)) {
    return BUDGET_EXHAUSTED_MESSAGE;
  }

  const { masked, revealed, nested, exhausted } = analyzeCommand(command, budget);
  const views = revealed === masked ? [masked] : [masked, revealed];
  for (let r = 0; r < rules.length; r++) {
    if (views.some((view) => rules[r].test(view))) {
      return messages[r];
    }
  }
  if (exhausted) {
    return BUDGET_EXHAUSTED_MESSAGE;
  }

  if (depth >= MAX_NESTING_DEPTH) {
    return null;
  }
  for (const inner of nested) {
    const message = checkAtDepth(rules, messages, inner, depth + 1, budget);
    if (message !== null) {
      return message;
    }
  }

  return null;
}

export function checkCommand(rules: Rule[], command: string): string | null {
  const budget: Budget = { checks: 0, work: 0, seen: new Map() };
  return checkAtDepth(
    rules.map((rule) => new RegExp(rule.pattern, "i")),
    rules.map((rule) => rule.message),
    command,
    0,
    budget,
  );
}
