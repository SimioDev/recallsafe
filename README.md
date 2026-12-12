# RecallSafe

<p align="center">
  <img src="assets/logo.png" alt="RecallSafe" width="200">
</p>

Bash guardrails, semantic memory, and quota tracking for Claude Code, all running as local files on your own machine. One install, zero external services: no cloud account, no vault, no server to run, and nothing that stops working the day a vendor decides to paywall it.

## What it does

RecallSafe stands on three pillars:

1. **Configurable Bash guardrails.** A set of ~40 regex rules across roughly a dozen categories is checked against every Bash command Claude Code is about to run: the original `kubectl` writes, Docker Swarm writes, `git push --force` to main/master/develop/release, `rm -rf` on a root path, `terraform destroy`, `DROP TABLE/DATABASE`, plus everyday coverage added since: filesystem/disk safety (`dd`/`mkfs`/`parted`/`sgdisk` on a raw block device), permissions (`chmod 777`, recursive `chmod`/`chown` on a system root path), process-killing (`kill -9`/`pkill`/`killall` on PID 1 or a critical process), service management (`systemctl`/`service` stop on a critical service), credential destruction (destructive writes to `.ssh`/`.aws`/`.kube`/`.gnupg`/`.docker`), package-registry publish/unpublish (`npm unpublish`/`cargo yank`/`gem yank`/`nuget delete`), plain Docker and Helm (`docker system/volume prune`, `docker rm -f`/`docker kill` on every container, `docker rmi -f` on every image, `helm uninstall`), database CLIs beyond raw SQL (`redis-cli FLUSHALL`/`FLUSHDB`, `mongosh`/`mongo --eval` dropping a database or collection, `mongorestore --drop`, `mysqladmin drop`), basic cloud CLI (`aws s3 rm --recursive`/`rb --force`/`sync --delete`, `aws ec2 terminate-instances`, `aws rds delete-db-instance --skip-final-snapshot`, `gcloud compute/sql instances delete`, `az vm delete`, `az group delete`), and expanded git safety (`git reset --hard`, `git clean -fd`, `git branch -D` on a protected branch). A match blocks the command with an explanatory message; everything else passes through untouched. Rules live in a real, hand-editable YAML file. This is solid everyday coverage across real categories, not a 100+-category enterprise policy engine; see "What the guardrails are not" below for the honest limits. Claude Code itself has no equivalent of this today, and pairing it with the local memory and quota tracking below in one lightweight package is the genuinely unique part.
2. **Semantic memory across sessions.** When a session ends, RecallSafe embeds what you actually worked on (locally, with an ONNX model) and stores it as a line of JSON in `~/.recallsafe/memory.jsonl`. When a new session starts in the same working directory, it searches that history by embedding similarity and prints the most relevant past context back into the session. Claude Code's own built-in memory feature stores notes it writes about corrections and preferences; RecallSafe's memory is a different thing: real semantic recall over the actual content of past sessions, not a running list of stated preferences. Use either, or both; they do not conflict.
3. **Quota / cost awareness, with a pacing signal Claude Code itself can't give you.** On `SessionEnd`, RecallSafe reads the session's own transcript file (Claude Code passes its path as `transcript_path` in the hook payload), sums the 4 token-usage fields (input, output, cache-creation, cache-read) across every assistant-turn line in it, and appends the totals to `~/.recallsafe/quota.jsonl`. `recallsafe status` reads that file back and reports today/week totals, bucketed by **UTC** day and ISO week, plus (once there's at least one complete prior week of local history) a pacing line: how this week's daily usage rate compares to your own historical average. Claude Code's native `/usage` command and in-session threshold warning are real-time and tied to your actual plan limit; RecallSafe cannot and does not try to match that. What it adds instead is a persistent local history of your own usage over time, something a live-only warning doesn't keep. See the note under diagram 3 below for the caveat on this data source.

Everything is local files under `~/.recallsafe/` plus one hook-registration pass into `~/.claude/settings.json`. No vault, no multi-agent orchestration, no cloud account, and nothing phoning home.

## Quickstart

**Install it globally first. This step is required, not optional:**

```bash
npm install -g recallsafe
```

`npx recallsafe init` alone is **not** sufficient and must not be treated as the complete setup: `npx`'s PATH shim only exists for the duration of the `npx` process itself. Once `init` finishes and `npx` exits, Claude Code's later hook invocations run under the normal shell PATH, where a `recallsafe` that was only ever installed via a transient `npx` run is not found (the hook silently no-ops, forever; see `init`'s own PATH check below). Install globally (or with your package manager's equivalent, e.g. a pinned version in a project devDependency plus a shim on PATH), then run:

```bash
recallsafe init
```

This merges four hooks (`SessionStart`, `PreToolUse`/Bash, `PostToolUse`, `SessionEnd`) into your `~/.claude/settings.json`, without touching any hooks or `statusLine` you already have configured. It's idempotent: running it again never duplicates an entry it already added.

```bash
recallsafe status       # memory count + most recent entry, today/week quota, guardrail rule count
recallsafe rules edit   # open ~/.recallsafe/rules.yaml in $EDITOR (or print its path if $EDITOR is unset)
recallsafe --help       # command list
```

`recallsafe hook <name>` also exists, but it's internal: Claude Code invokes it itself after `init`, and it isn't something you run by hand.

`recallsafe init` checks, after merging the hooks, whether `recallsafe` actually resolves on your real PATH (via `which recallsafe`) and prints a loud warning, without failing the command, if it won't be resolvable for future hook invocations, pointing you back at the global-install step above.

## How it works

### 1. Guardrail check on every Bash command (`PreToolUse`)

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

#### What the guardrails are not

The Bash guardrails are a best-effort heuristic layer meant to catch *accidental* destructive commands typed by an AI agent or a careless human. They are **not** a sandbox, **not** a complete shell parser, and **not** a security boundary against a deliberately adversarial actor who controls the command text. Anyone who wants to get a destructive command past a regex filter can.

Known, accepted gaps, even after the quoting/comment/heredoc/nested-execution work above:

- Text piped or redirected into a shell: `echo 'rm -rf /' | sh`, `bash <<'EOF' ... EOF`, `bash <<< '...'`. Catching these needs data-flow tracking through pipes and stdin.
- `xargs` / `find -exec` argument assembly, where the destructive command is built from input at runtime.
- `source` / `.` of an external script, and running a script file in general: only the command line is inspected, never the files it runs.
- The arithmetic-expansion fallback: bash runs `$((cmd) )` (note the space) as a command substitution, but the scanner reads it as arithmetic and does not check it.
- A quoted command name (`"bash" -c '...'`, `"eval" ...`) is not recognised as a shell or `eval`, so only one level of its quoted argument is checked.
- A bare `)` from a `case` pattern inside `$(...)` ends that substitution early in the scanner.
- A quoted command keyword combined with a quoted fake exclusion, for example `kubectl "delete" pod x -l 'a=--dry-run=client'`.
- `sed` and `awk` programs are treated as text, although both can run commands (`e`, `system()`).
- `mongosh`/`mongo --eval` destructive matching is a regex over a JS string argument, not a JS parser: indirection (`db.getSiblingDB("x").dropDatabase()`), bracket/dynamic property access (`db["users"].drop()`), a variable holding the collection, string concatenation, or anything else that computes the call at runtime instead of spelling it out literally all evade it.
- `redis-cli` flush matching only covers the direct-argument form; `echo FLUSHALL | redis-cli` and other piped/stdin forms are not recognized, the same class of gap as text piped into a shell above.
- The basic cloud CLI (AWS/GCP/Azure) rules target only the most common, highest-blast-radius literal invocations, not full coverage: a `gcloud alpha`/`gcloud beta` release-track word between `gcloud` and the subcommand group is not matched, config files/profiles/environment variables that set region or project are invisible to a regex, a resource identifier read from a file or stdin (`--ids file://ids.txt`) is not inspected, and AWS's own `--dryrun` flag on `aws s3` is not recognized as an exemption (a dry-run S3 delete is still blocked — a deliberate false-positive-over-false-negative tradeoff).
- Variable indirection and building a command name or argument at runtime (`x=rm; $x -rf /`, `${!x}`), aliases and shell functions.
- Recursion into nested commands stops after 8 levels (anything deeper is not checked).
- The rule patterns themselves are regexes with their own blind spots, and they slow down on a single very long statement with no separators (about 2.5 s for 90 KB).
- Any obfuscation that is expressive enough to compute the dangerous command, which a determined adversarial input can always construct.

If you need a hard boundary, run the agent in a container, VM, or with credentials that cannot do the damage in the first place. Treat RecallSafe's guardrails as a seatbelt, not a lock.

### 2. Memory injection on session start (`SessionStart`)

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

### 3. Session buffering, memory finalization, and quota recording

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

**Known open risk, not yet handled:** `sumTranscriptUsage` re-reads and re-sums the *entire* transcript file from the start every time it runs. If a session is resumed via `--resume` and Claude Code fires `SessionEnd` more than once against the same (growing) transcript file, each firing re-records the full cumulative total as a new, separate `quota.jsonl` entry — which would inflate `recallsafe status`'s today/week totals across entries, even though within any single entry the usage itself is now correctly deduped. This is a session-level accounting question (not within-call double counting) and is out of scope for the current fix; it's called out here rather than silently left wrong. The same inflation would skew the pacing line's historical average for the affected week, in the direction of reporting a higher baseline than actually happened.

## Requirements

- **Node.js `>=22.12.0`** (pinned in `package.json`'s `engines.node`).
- **No account, no cloud service.** All storage is local files. The *first* time embeddings are needed, `@huggingface/transformers` fetches the `Xenova/all-MiniLM-L6-v2` model file once over the network; after that it's cached and runs fully offline. If that fetch fails or times out, embedding calls resolve to `null` rather than hanging or crashing: memory search then falls back to recency order instead of similarity.
- **What gets written where:**
  - `~/.claude/settings.json`: four hook entries merged in by `recallsafe init` (existing hooks and `statusLine` are left untouched).
  - `~/.recallsafe/rules.yaml`: guardrail rules.
  - `~/.recallsafe/memory.jsonl`: semantic memory entries.
  - `~/.recallsafe/quota.jsonl`: token usage entries.
  - `~/.recallsafe/buffers/<session_id>.log`: scratch buffer for the current session's actions, deleted once it's folded into `memory.jsonl` at session end.

## Config files

| File | Purpose | Notes |
|---|---|---|
| `~/.recallsafe/rules.yaml` | Guardrail rules (`pattern` + `message` pairs) | Real YAML via `js-yaml`, created with a header comment on first `init`, meant to be hand-edited: open it with `recallsafe rules edit`. Comments are preserved as you'd expect from a normal YAML file. |
| `~/.recallsafe/memory.jsonl` | One JSON object per line: `{ timestamp, cwd, text, embedding }` | Appended at session end; read back by `SessionStart` and by `recallsafe status`. |
| `~/.recallsafe/quota.jsonl` | One JSON object per line: `{ timestamp, input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens }` | Read back by `recallsafe status`, bucketed by UTC day/week. |

Example `rules.yaml` entry:

```yaml
# RecallSafe guardrail rules. Edit freely, add comments, see README
- pattern: \bterraform\s+destroy\b
  message: >-
    terraform destroy blocked: this can tear down live infrastructure. Run
    terraform plan -destroy first and confirm explicitly.
```

## Benchmarks

From the committed `benchmarks/report.json` (generated `2026-12-12T22:36:47.280Z`):

- **Hook overhead**, 1000 iterations: median **0.0657 ms**, p95 **0.1424 ms** (rounded to 4 decimal places for display; `report.json` keeps the raw measured values).
  > This measures **in-process function-call overhead only** (calling the handler function directly in the same process). It does **not** measure the real subprocess-spawn latency that an actual Claude Code hook invocation pays per call; don't read it as end-to-end hook latency.
- **Guardrail coverage**: 59 destructive samples, 53 safe samples, 112 total, expanded from the original 15/15/30 to also exercise every rule category added since (filesystem/disk, permissions, credential destruction, process-killing, service management, package-registry publish/unpublish, plain Docker + Helm, database CLIs, cloud CLI, expanded git safety), each with a few destructive samples and a few benign-lookalike samples (exercising the rule's own exemptions, e.g. `--dry-run`, a single named target instead of "every container/image", `--final-db-snapshot-identifier`). **59/59** destructive commands blocked, **0** false positives on the safe samples.

Reproduce with `npm run bench`.

## Development

```bash
npm test   # builds then runs the full vitest suite
```
