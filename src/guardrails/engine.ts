import type { Rule } from "./rules.js";
import {
  isBlank,
  isWordBreak,
  readWord,
  lexRegion,
  type QuotedPart,
  type QuotedToken,
  type Token,
} from "./lexer.js";
import { commandNameEnds, textCommandEnds, textFlagEnds, type Surface } from "./anchors.js";

/**
 * Quote masking (formerly maskQuotedSpans, then scanRegion; since the last
 * round below, `lexRegion` in lexer.ts plus `renderViews` here).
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
 *
 * Round 8 (round 9 in the project's own count): formalized the engine into a
 * real tokenizer/token-stream architecture, no behavior change, in
 * preparation for expanded rule coverage. Rounds 1-7 above refer to
 * `scanRegion`, `scanSubstitution`, `scanBackticks`, `consumeHeredocBodies`,
 * `neutralizeRevealSeparator`, `maskTextSinks` and `maskQuotedWord`, which
 * wrote the masked and revealed views directly into two shared character
 * arrays while scanning. That single pass is now split in three stages:
 *
 * 1. Lexing (`lexer.ts`). `tokenize`/`lexRegion` run the same state machine
 *    (none / single / double / ansi-c, comments, heredocs) and emit a token
 *    tree instead of writing views: `word`, `blank`, `newline`, `operator`,
 *    `comment`, `heredoc-op`, `heredoc-body`, `quoted` (with `content` and
 *    embedded parts), `substitution`, `backtick`, `arithmetic` and
 *    `depth-limit`. At `$(`, `$((`, `((` and a top-level backtick the lexer
 *    re-enters itself on the inner region and stores the inner tokens as
 *    `children`, which is what `scanRegion`'s recursion did. Heredoc bodies
 *    of unquoted delimiters carry the substitutions bash expands in them.
 * 2. Rendering (`renderViews` below). Each token type declares its writes:
 *    quoted content becomes MASK in the masked view and keeps its text in
 *    the revealed view with separator characters neutralized (round 7,
 *    finding H); quote delimiters are removed from the revealed view;
 *    comments and heredoc bodies are hidden from both; a substitution or
 *    backtick embedded in double quotes is masked whole in the masked view.
 *    The text-sink pass (round 7, finding G) no longer writes into the
 *    revealed view: `textSinkRanges` returns the quoted ranges of sink
 *    arguments as an overlay that is applied after rendering.
 * 3. Extraction. `collectExecuted` walks the token tree for the bodies of
 *    the outermost substitutions and backticks, and the command-name
 *    extractors (`bash -c`, `eval`, `psql -c`, `ssh` ...) still match
 *    against the masked view and read words with `readWord`. Every
 *    extracted string is checked by re-running `tokenize` on it one nesting
 *    level deeper, under the same Budget.
 *
 * The transitions, depth limits, budget accounting and the order in which
 * nested strings are checked are unchanged. Equivalence was checked by
 * comparing the masked view, revealed view, nested list and budget usage
 * of the old and new implementations over the test corpus, every prefix of
 * it and a large set of random shell-like strings.
 *
 * Round 9 (round 10 in the project's own count): command-position anchoring
 * moved off regexes over the rendered masked string, no behavior change.
 * Rounds 5 to 8 found most of their bugs in exactly this code (the eval
 * recursion blow-up, the `rm -rf /;` boundary, operands hidden by a sink
 * anchor, the loose sink anchor), so it now sits on the token stream like
 * the rest before rules are added on top of it.
 *
 * 1. `renderViews` no longer writes MASK characters into a copy of the
 *    command. It sets a `hidden` flag per code point, with the same writes
 *    in the same order, and the masked string is derived from that map. The
 *    token walk is now the single source of what the masked view hides.
 * 2. anchors.ts replaces COMMAND_START, SHELL_NAME, EVAL_NAME, PSQL_NAME,
 *    MYSQL_NAME, SU_NAME, SSH_NAME, STATEMENT_SEP, TEXT_COMMAND_START,
 *    TEXT_COMMAND and TEXT_FLAG. Each anchor is an explicit grammar over the
 *    original characters at positions the token walk left visible, and
 *    returns code-point offsets, so the UTF-16 offset table is gone and the
 *    MASK character no longer takes part. To the regexes a hidden run was a
 *    run of `\w`; no anchor can reach one, because every hidden region
 *    starts at or right after a character no anchor accepts inside a name
 *    or flag (a quote delimiter, `#`, a newline) and ends right before one,
 *    so treating hidden positions as "not text" is exact. EXTRACTORS is now a
 *    table of name lists, still checked one extractor at a time and every
 *    site of one before the next, which fixes the order of `nested` and the
 *    point at which the budget runs out. The text-sink grammar memoizes its
 *    result per position: an assignment value can span later separators,
 *    so the regex re-read the same text from every one of them and was
 *    quadratic (30,000 repetitions of `;A=x A=x` took about 15 s, a quarter
 *    of the hook timeout; it is now under 0.1 s). None of the anchor work is
 *    charged to the Budget, as before.
 * 3. Kept as they were, deliberately, because changing them changes
 *    behavior (each repro below was checked against the round 8 engine):
 *    - The anchors use the historical boundary sets, not the lexer's word
 *      starts. A nested-execution name counts after any JavaScript
 *      whitespace or `; & | ( )` or backtick, escaped or not, inside a
 *      heredoc delimiter or right after a closing `)` (`echo\ bash -c y`,
 *      `a<NBSP>sh -c y`, `cat << bash -c y`, `x)bash -c y` are all sites),
 *      and not after the lexer operators `<` and `>` (`a<bash -c y` is
 *      not). Text sinks count after `\n`, including an escaped one, but not
 *      after `\r`. Moving to the lexer's own word starts is a separate,
 *      reviewable behavior change.
 *    - Extracted values and word ends still come from `readWord` over the
 *      raw characters, not from tokens. `readWord` disagrees with the lexer
 *      on purpose in cases that change the nested strings and the budget:
 *      `bash -c "$(echo "x")"` extracts `$(echo x)` (a double-quoted span
 *      ends at the inner quote) where the token is `$(echo "x")`;
 *      `` echo `eval foo` bar `` extracts ``foo` bar`` (it runs past the
 *      closing backtick); `eval a #b c` extracts `a #b c` (no comments);
 *      `bash -c $(echo ")")` extracts `$(echo "))` (`skipBalancedParens`
 *      ignores quotes); `eval ((x)) y` extracts nothing. Every extracted
 *      string is still checked by re-lexing it one level deeper.
 *
 * Equivalence was checked against the round 8 engine on the same fields as
 * round 8 (masked and revealed views, nested list and order, exhaustion,
 * budget work, `checkCommand` with the default and custom rules), with a
 * generator aimed at anchors and extraction: names with and without paths,
 * every boundary character above, escaped and quoted variants, flags in
 * every position, assignments and keywords, and the whole set wrapped in
 * `$(...)`, `"$(...)"`, backticks, `bash -c`, `eval`, `ssh host "..."`,
 * `su -c`, heredocs and nesting deep enough to reach the scan depth limit.
 *
 * Round 10 (round 11 in the project's own count): `checkCommand` always
 * compiled every rule's pattern with the `i` flag, with no way for a rule to
 * opt out. That is correct for almost every rule here (shells and the CLIs
 * they invoke are themselves case-insensitive about their own command/flag
 * names in practice, so matching case-insensitively only helps catch more
 * real invocations). It breaks down for exactly one real distinction: git's
 * `-D` (force branch delete) versus `-d` (safe delete, refuses on unmerged
 * work) differ ONLY by letter case, and JavaScript's RegExp has no inline
 * per-group case toggle (no PCRE-style `(?-i:...)`; confirmed on Node 22,
 * engines' declared minimum) and no Unicode property escape or character
 * class that survives the `i` flag's canonicalization -- `\p{Lu}` still
 * matches `d` under `/iu`. A rule whose pattern spelled out `-D` would, once
 * compiled case-insensitively, match `-d` too, silently blocking the
 * explicitly-required-safe `git branch -d` on any branch. Fix: `Rule` gained
 * an optional `caseSensitive` field; `checkCommand` compiles that rule with
 * `""` instead of `"i"` when it is set. Every existing rule leaves it unset
 * and keeps compiling case-insensitively, unchanged. See rules.ts for the
 * one rule that sets it and why that is the only place that needs it.
 */
const MASK = "x";
const MAX_NESTING_DEPTH = 8;

interface Views {
  /** Masked view: 1 where a quoted span, comment or heredoc body hides the character. */
  hidden: Uint8Array;
  /** Revealed view: quote delimiters removed, comments and heredoc bodies hidden. */
  rev: string[];
}

function maskRange(view: string[], from: number, to: number, keepNewlines: boolean): void {
  for (let k = from; k < to; k++) {
    if (!(keepNewlines && view[k] === "\n")) {
      view[k] = MASK;
    }
  }
}

function hideMasked(hidden: Uint8Array, chars: string[], from: number, to: number, keepNewlines: boolean): void {
  for (let k = from; k < to; k++) {
    if (!(keepNewlines && chars[k] === "\n")) {
      hidden[k] = 1;
    }
  }
}

/** Hides text bash never runs (comments, heredoc bodies) from both views. */
function hideRange(chars: string[], views: Views, from: number, to: number): void {
  hideMasked(views.hidden, chars, from, to, true);
  maskRange(views.rev, from, to, true);
}

// Round 8, fix 2: quote removal in the revealed view (see renderQuoted below)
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

/**
 * Applies a token's writes to both views. Positions no token writes keep the
 * original character. Tokens are rendered in stream order and a container's
 * own writes come before its children's, except that an embedded
 * substitution inside double quotes masks its whole extent in the masked
 * view after its children are rendered; this is the order in which the
 * pre-round-9 scanner wrote the same positions.
 */
function renderToken(chars: string[], token: Token, views: Views): void {
  switch (token.type) {
    case "comment":
      hideRange(chars, views, token.start, token.end);
      return;
    case "heredoc-body":
      hideRange(chars, views, token.start, token.end);
      renderTokens(chars, token.children, views);
      return;
    case "quoted":
      renderQuoted(chars, token, views);
      return;
    case "substitution":
    case "arithmetic":
      renderTokens(chars, token.children, views);
      return;
    case "backtick":
      if (token.children !== null) {
        renderTokens(chars, token.children, views);
      }
      return;
    default:
      return;
  }
}

function renderTokens(chars: string[], tokens: Token[], views: Views): void {
  for (const token of tokens) {
    renderToken(chars, token, views);
  }
}

function renderQuoted(chars: string[], token: QuotedToken, views: Views): void {
  const { hidden, rev } = views;
  for (let k = token.start; k < token.contentStart; k++) {
    rev[k] = "";
  }
  if (token.terminated) {
    for (let k = token.contentEnd; k < token.end; k++) {
      rev[k] = "";
    }
  }
  for (const part of token.parts) {
    if (part.type === "content") {
      for (let k = part.start; k < part.end; k++) {
        hidden[k] = 1;
        if (REVEAL_SEPARATOR_CHARS.has(chars[k])) {
          rev[k] = REVEAL_SEPARATOR_NEUTRAL;
        }
      }
    } else {
      renderToken(chars, part, views);
      hideMasked(hidden, chars, part.start, part.end, false);
    }
  }
}

function renderViews(chars: string[], tokens: Token[]): Views {
  const views: Views = { hidden: new Uint8Array(chars.length), rev: chars.slice() };
  renderTokens(chars, tokens, views);
  return views;
}

/**
 * Bodies of the substitutions bash executes as part of this command line,
 * in source order. Only the outermost substitutions are collected: what is
 * nested inside them is found when their body is itself re-tokenized and
 * checked one level deeper.
 */
function collectExecuted(tokens: ReadonlyArray<Token | QuotedPart>, into: string[]): void {
  for (const token of tokens) {
    switch (token.type) {
      case "substitution":
      case "backtick":
        into.push(token.body);
        break;
      case "arithmetic":
      case "heredoc-body":
        collectExecuted(token.children, into);
        break;
      case "quoted":
        collectExecuted(token.parts, into);
        break;
      default:
        break;
    }
  }
}

const SSH_OPTIONS_WITH_ARGUMENT = "BbcDEeFIiJLlmOoPpQRSWw";

const MAX_CHECKS = 1000;
const MAX_WORK_CHARS = 2_000_000;
export const BUDGET_EXHAUSTED_MESSAGE =
  "Command blocked: it is too large or too deeply nested for the guardrail scanner to check within its work budget. Split it into smaller commands.";

export interface Budget {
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

interface Extractor {
  names: readonly string[];
  /** Whether the name may carry a directory (`/bin/bash`). */
  allowPath: boolean;
  extract: (chars: string[], i: number) => Extraction;
}

// Checked in this order, and every site of one extractor before the next:
// the order of `nested` and the point at which the budget runs out depend on
// it.
const EXTRACTORS: Extractor[] = [
  { names: ["bash", "sh", "zsh", "dash", "ksh", "ash"], allowPath: true, extract: shellCommandStringAfter },
  { names: ["eval"], allowPath: false, extract: evalArgumentsAfter },
  { names: ["psql"], allowPath: true, extract: (chars, i) => optionValuesAfter(chars, i, "c", "command") },
  { names: ["mysql", "mariadb"], allowPath: true, extract: (chars, i) => optionValuesAfter(chars, i, "e", "execute") },
  { names: ["su"], allowPath: true, extract: (chars, i) => optionValuesAfter(chars, i, "c", "command") },
  { names: ["ssh"], allowPath: true, extract: sshRemoteCommandAfter },
];

/**
 * Adds to `ranges` the quoted parts of the word starting at or after `i`.
 * Returns the end of that word, or null if there is none before the next
 * operator, newline or comment.
 */
function quotedRangesOfWord(
  chars: string[],
  i: number,
  ranges: Array<[number, number]>,
): number | null {
  while (i < chars.length && isBlank(chars[i])) {
    i++;
  }
  if (i >= chars.length || isWordBreak(chars[i]) || chars[i] === "#") {
    return null;
  }
  const word = readWord(chars, i, chars.length, ranges);
  return word.end > i ? word.end : null;
}

/**
 * Quoted ranges of the arguments of text sinks (round 7, finding G), to be
 * masked in the revealed view. Sinks are located on the visible surface of
 * the token stream (anchors.ts).
 */
function textSinkRanges(surface: Surface): Array<[number, number]> {
  const { chars } = surface;
  const ranges: Array<[number, number]> = [];
  let walkedUpTo = -1;
  for (let i of textCommandEnds(surface)) {
    if (i < walkedUpTo) {
      continue;
    }
    for (let end = quotedRangesOfWord(chars, i, ranges); end !== null; end = quotedRangesOfWord(chars, i, ranges)) {
      i = end;
    }
    walkedUpTo = i;
  }
  for (let i of textFlagEnds(surface)) {
    if (chars[i] === "=") {
      i++;
    }
    quotedRangesOfWord(chars, i, ranges);
  }
  return ranges;
}

export interface Analysis {
  tokens: Token[];
  masked: string;
  revealed: string;
  nested: string[];
  exhausted: boolean;
}

/** The characters and hidden map the anchors read for `command`. */
export function surfaceOf(command: string): Surface {
  const chars = [...command];
  const { tokens } = lexRegion(chars, 0, chars.length, "top", 0);
  return { chars, hidden: renderViews(chars, tokens).hidden };
}

export function analyzeCommand(command: string, budget: Budget): Analysis {
  const chars = [...command];
  const { tokens } = lexRegion(chars, 0, chars.length, "top", 0);
  const { hidden, rev } = renderViews(chars, tokens);
  const surface: Surface = { chars, hidden };
  const maskedChars = chars.map((ch, k) => (hidden[k] === 0 ? ch : MASK));
  const masked = maskedChars.join("");

  for (const [from, to] of textSinkRanges(surface)) {
    maskRange(rev, from, to, false);
  }
  const revealed = rev.join("");

  const executed: string[] = [];
  collectExecuted(tokens, executed);
  collectShellHeredocs(chars, maskedChars, tokens, executed);
  const nested = new Set(executed);
  let exhausted = false;
  outer: for (const { names, allowPath, extract } of EXTRACTORS) {
    for (const start of commandNameEnds(surface, names, allowPath)) {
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

  return { tokens, masked, revealed, nested: [...nested], exhausted };
}

const SHELL_ON_LINE = /(?:^|[\s;&|(])(?:\S*\/)?(?:ba|z|da|k|a)?sh(?=[\s;&|)<>]|$)/;

function collectShellHeredocs(chars: string[], masked: string[], tokens: Token[], into: string[]): void {
  const ops = tokens.filter((t) => t.type === "heredoc-op");
  const bodies = tokens.filter((t) => t.type === "heredoc-body");
  for (let k = 0; k < Math.min(ops.length, bodies.length); k++) {
    let from = ops[k].start;
    while (from > 0 && chars[from - 1] !== "\n") {
      from--;
    }
    let to = ops[k].end;
    while (to < chars.length && chars[to] !== "\n") {
      to++;
    }
    if (SHELL_ON_LINE.test(masked.slice(from, to).join(""))) {
      into.push(chars.slice(bodies[k].start, bodies[k].end).join(""));
    }
  }
}

const IFS_EXPANSION = /\$\{IFS(?:[^}]*)\}|\$IFS\b/g;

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
  const base = revealed === masked ? [masked] : [masked, revealed];
  const views = [...base];
  for (const view of base) {
    const spaced = view.replace(IFS_EXPANSION, " ");
    if (spaced !== view) {
      views.push(spaced);
    }
  }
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
    // Case-insensitive by default (round 10/11: see docstring above), except
    // a rule that explicitly opts into case-sensitive matching via
    // `caseSensitive: true` (currently only GIT_BRANCH_FORCE_DELETE_PROTECTED
    // in rules.ts, which must tell `-D` apart from `-d`).
    rules.map((rule) => new RegExp(rule.pattern, rule.caseSensitive ? "" : "i")),
    rules.map((rule) => rule.message),
    command,
    0,
    budget,
  );
}
