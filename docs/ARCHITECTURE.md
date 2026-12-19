# Architecture

Internal mechanics of the three pillars, for auditing RecallSafe's own security
and correctness claims. If you just want to use the tool, the README is
enough; this is for verifying how it actually works.

## 1. Guardrail check on every Bash command (`PreToolUse`)

```mermaid
sequenceDiagram
    participant CC as Claude Code
    participant Hook as recallsafe hook pretooluse-bash
    participant Rules as loadRules(~/.recallsafe/rules.yaml)
    participant Engine as checkCommand()

    CC->>Hook: PreToolUse/Bash, stdin JSON { tool_input.command }
    Hook->>Rules: loadRules(path)
    Rules-->>Hook: parsed rules.yaml, or DEFAULT_RULES if the file is missing/unreadable
    Hook->>Hook: validate parsed result is an array of { pattern, message } strings,<br/>else fall back to DEFAULT_RULES (handles a hand-edit that parses as YAML<br/>but isn't a well-formed rule list)
    Hook->>Engine: checkCommand(rules, command)
    alt command matches a rule
        Engine-->>Hook: message
        Hook-->>CC: exit 2 + stderr message (command blocked)
    else no rule matches
        Engine-->>Hook: null
        Hook-->>CC: exit 0 (command allowed)
    end
```

Each rule is tested against two views of the command and fires if it matches either. The first view masks everything bash would not execute as part of the command line: the contents of `'...'`, `"..."` and `$'...'` strings, `#` comments and heredoc bodies. The second view keeps comments and heredoc bodies masked but removes the quotes, so a normally quoted operand of the destructive command itself (`rm -rf "$HOME"`, `git push -f origin 'master'`) is still seen. In that second view only the arguments of known pure-text commands are masked: every argument of `echo`, `printf`, `grep`/`egrep`/`fgrep`/`rg`, `sed` and `awk`, and the value of `-m`/`--message`/`--title`/`--body`. That is why `git commit -m "terraform destroy docs"` is not blocked. A quoted argument of any other command is visible, so a destructive phrase inside, say, `python3 -c "..."` or `curl -d "..."` will be blocked.

`checkCommand` also pulls out text that bash *does* execute as a nested command and checks it recursively with the same rules: `$(...)`, backticks, the string after `bash -c` / `sh -c`, the arguments of `eval`, command substitutions inside unquoted heredoc bodies, `psql -c`, `mysql -e`, `su -c`, and the remote command of `ssh host '...'`. So `echo "$(rm -rf /)"`, `psql -c "DROP TABLE users"` and `ssh host 'rm -rf /'` are blocked. The total work per command is capped; a command too large or too deeply chained to check within that cap is blocked, not allowed.

A text-sink name (`echo`, `grep`, `sed`, ...) only counts as actually invoked, and masks what follows it, when it is genuinely in command position: at the start of the command, or right after a real `; & | ( ) \` ` separator or a newline, optionally through `sudo`/`xargs`/a `VAR=value` prefix. A sink word that is merely some other command's own argument, as in `rm -rf grep "$HOME"` or `git push --force origin echo "main"`, is not treated as invoked, so the real destructive command right after it is still seen.

The `rm -rf` root-level rule's target covers `/`, a single top-level path with or without a trailing slash and/or a `*` glob (`/home`, `/home/`, `/usr/`, `/*`), `~`, `~/`, `~/*`, `~/.*`, and `$HOME`/`${HOME}` with or without a trailing slash and/or glob (`$HOME/`, `$HOME/*`). A deeper path (`/usr/local/`, `~/Documents/`, `$HOME/projects/`) is deliberately not matched; only one top-level segment is, same boundary `/home` already had.

### What the guardrails are not

The Bash guardrails are a best-effort heuristic layer meant to catch *accidental* destructive commands typed by an AI agent or a careless human. They are **not** a sandbox, **not** a complete shell parser, and **not** a security boundary against a deliberately adversarial actor who controls the command text. Anyone who wants to get a destructive command past a regex filter can.

Known, accepted gaps, even after the quoting/comment/heredoc/nested-execution work above:

- Literal text piped or redirected into a shell: `echo 'rm -rf /' | sh`, `bash <<< '...'`. Catching these needs data-flow tracking through pipes and stdin. Two common forms are covered: `curl`/`wget`/`base64` piped into a shell is blocked by a rule, and a heredoc whose line runs a shell (`bash <<'EOF'`, `cat <<EOF | sh`) has its body checked as nested code.
- `xargs` argument assembly and `find -exec` with a computed command, where the destructive command is built from input at runtime. `find` on `/`, `~` or `$HOME` with `-delete` or `-exec rm` is blocked literally.
- `$IFS` and `${IFS...}` are treated as a space, which closes the `rm${IFS}-rf${IFS}/` class. Other ways to build a separator or a word at runtime are not.
- `source` / `.` of an external script, and running a script file in general: only the command line is inspected, never the files it runs.
- The arithmetic-expansion fallback: bash runs `$((cmd) )` (note the space) as a command substitution, but the scanner reads it as arithmetic and does not check it.
- A quoted command name (`"bash" -c '...'`, `"eval" ...`) is not recognised as a shell or `eval`, so only one level of its quoted argument is checked.
- A bare `)` from a `case` pattern inside `$(...)` ends that substitution early in the scanner.
- A quoted command keyword combined with a quoted fake exclusion, for example `kubectl "delete" pod x -l 'a=--dry-run=client'`.
- `sed` and `awk` programs are treated as text, although both can run commands (`e`, `system()`).
- `mongosh`/`mongo --eval` destructive matching is a regex over a JS string argument, not a JS parser: indirection (`db.getSiblingDB("x").dropDatabase()`), bracket/dynamic property access (`db["users"].drop()`), a variable holding the collection, string concatenation, or anything else that computes the call at runtime instead of spelling it out literally all evade it.
- `redis-cli` flush matching only covers the direct-argument form; `echo FLUSHALL | redis-cli` and other piped/stdin forms are not recognized, the same class of gap as text piped into a shell above.
- The basic cloud CLI (AWS/GCP/Azure) rules target only the most common, highest-blast-radius literal invocations, not full coverage: a `gcloud alpha`/`gcloud beta` release-track word between `gcloud` and the subcommand group is not matched, config files/profiles/environment variables that set region or project are invisible to a regex, a resource identifier read from a file or stdin (`--ids file://ids.txt`) is not inspected, and AWS's own `--dryrun` flag on `aws s3` is not recognized as an exemption (a dry-run S3 delete is still blocked, a deliberate false-positive-over-false-negative tradeoff).
- Variable indirection and building a command name or argument at runtime (`x=rm; $x -rf /`, `${!x}`), aliases and shell functions.
- Recursion into nested commands stops after 8 levels (anything deeper is not checked).
- The rule patterns themselves are regexes with their own blind spots, and they slow down on a single very long statement with no separators (about 2.5 s for 90 KB).
- Any obfuscation that is expressive enough to compute the dangerous command, which a determined adversarial input can always construct.

If you need a hard boundary, run the agent in a container, VM, or with credentials that cannot do the damage in the first place. Treat RecallSafe's guardrails as a seatbelt, not a lock.

## 2. Memory injection on session start (`SessionStart`)

```mermaid
sequenceDiagram
    participant CC as Claude Code
    participant Hook as recallsafe hook session-start
    participant Embed as embed()
    participant Store as search() over memory.jsonl

    CC->>Hook: SessionStart, stdin JSON { cwd }
    Hook->>Embed: embed("Working directory: " + cwd)
    Embed-->>Hook: query embedding (or null if embedding failed/timed out)
    Hook->>Store: search(memoryPath, embedding, { cwd, topK: 5 })
    Store-->>Hook: ranked past memory entries for this cwd
    Hook-->>CC: stdout, Recallsafe memory lines, one per entry (or nothing, if there's no history yet)
```

## 3. Session buffering, memory finalization, and quota recording

```mermaid
sequenceDiagram
    participant CC as Claude Code
    participant Post as recallsafe hook post-tool-use
    participant SessionEnd as recallsafe hook session-end
    participant Buf as ~/.recallsafe/buffers/SESSION_ID.log
    participant Mem as memory.jsonl
    participant Quota as quota.jsonl
    participant Status as recallsafe status

    CC->>Post: PostToolUse, stdin JSON { tool_name, tool_input }
    Post->>Buf: recordAction() appends "tool: detail" line

    CC->>SessionEnd: SessionEnd, stdin JSON { cwd, session_id, transcript_path }
    SessionEnd->>Buf: read buffered lines
    SessionEnd->>SessionEnd: embed(joined buffer text)
    SessionEnd->>Mem: appendEntry({ timestamp, cwd, text, embedding })
    SessionEnd->>Buf: delete buffer file

    SessionEnd->>SessionEnd: sumTranscriptUsage(transcript_path)<br/>reads the session's own JSONL transcript,<br/>sums usage across every assistant-turn line
    SessionEnd->>Quota: recordUsage(path, { usage: totals })
    Status->>Quota: getQuotaSummary(), sums today/week (UTC)
    Quota-->>Status: todayTokens, weekTokens
```

Both halves of this diagram are live: `post-tool-use` buffering → `session-end` finalize for memory, and the `transcript_path` read → `sumTranscriptUsage` → `recordUsage` chain for quota, run in the same `session-end` hook invocation. Each half fails open independently: a transcript-parsing problem never blocks memory finalization or vice versa.

**Caveat on the data source:** `transcript_path` points at Claude Code's own internal session transcript (one JSON object per line); a real assistant-turn line carries its usage at `line.message.usage` with the 4 field names RecallSafe reads, alongside other fields it ignores. This is the same file-based technique Claude Code's own hook documentation names as the sanctioned way for a `SessionEnd` hook to react to session data, and the same approach community tools like `ccusage` use, but the file's internal line format is not a stable public API and can change between Claude Code versions. `sumTranscriptUsage` is written defensively for this: a missing file, a malformed line, or a line that doesn't carry a usage object in the expected shape all degrade to contributing zero rather than crashing or aborting the sum.

A single assistant turn is written across *several* transcript lines (a thinking block, a text block, one line per `tool_use` block), and every one of those lines carries the SAME cumulative `usage` object for that turn, not an incremental delta. `sumTranscriptUsage` dedupes by `message.id` (the real Anthropic message id, identical across all lines of one turn) so a turn is only counted once instead of 2-3x over.

**Known open risk, not yet handled:** `sumTranscriptUsage` re-reads and re-sums the *entire* transcript file from the start every time it runs. If a session is resumed via `--resume` and Claude Code fires `SessionEnd` more than once against the same (growing) transcript file, each firing re-records the full cumulative total as a new, separate `quota.jsonl` entry, which would inflate `recallsafe status`'s today/week totals across entries, even though within any single entry the usage itself is now correctly deduped. This is a session-level accounting question (not within-call double counting) and is out of scope for the current fix; it's called out here rather than silently left wrong. The same inflation would skew the pacing line's historical average for the affected week, in the direction of reporting a higher baseline than actually happened.
