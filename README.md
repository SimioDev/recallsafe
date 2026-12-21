# RecallSafe

<p align="center">
  <img src="assets/logo.png" alt="RecallSafe" width="200">
</p>

🌐 [Leer en español](README.es.md) | 🌍 [Website](https://simiodev.github.io/recallsafe/) | 📝 [Changelog](CHANGELOG.md)

Bash guardrails, semantic memory, and quota tracking for Claude Code, all running as local files on your own machine. The guardrails also work with Cursor and opencode, and the memory with any MCP-capable agent (beta). One install, zero external services: no cloud account, no vault, no server to run, and nothing that stops working the day a vendor decides to paywall it.

## What it does

RecallSafe stands on three pillars:

1. **Configurable Bash guardrails.** Before your coding agent runs a Bash command, RecallSafe checks it against a set of 49 rules across a dozen categories. A match blocks the command with an explanatory message; everything else passes through untouched. Rules live in a hand-editable YAML file, so you add whatever your own infra needs.
   - `kubectl`/Docker Swarm writes, `git push --force` (also `+main` and `:main` refspecs) to main/master/develop/release, `git reset --hard`, `git clean -fd`, `rm -rf` on a root path, `find` with `-delete`/`-exec rm` on `/` or `~`, `curl`/`wget`/`base64` piped into a shell
   - Filesystem/disk (`dd`/`mkfs`/`parted`/`sgdisk` on a raw device), permissions (`chmod 777`, recursive `chmod`/`chown` on a system root path), credential destruction (`.ssh`/`.aws`/`.kube`/`.gnupg`/`.docker`)
   - Process-killing (`kill -9`/`pkill`/`killall` critical), service management (`systemctl`/`service` stop on a critical service)
   - Plain Docker + Helm (`docker system/volume prune`, `docker rm -f`/`rmi -f` on everything, `helm uninstall`), package-registry unpublish (`npm unpublish`/`cargo yank`/`gem yank`/`nuget delete`)
   - Database CLIs (`redis-cli FLUSHALL`/`FLUSHDB`, `mongosh`/`mongo --eval` dropping a DB/collection, `mongorestore --drop`, `mysqladmin drop`), raw SQL `DROP TABLE/DATABASE`, `terraform destroy`/`apply -destroy` (and `tofu`)
   - Basic cloud CLI (`aws s3 rm --recursive`/`rb --force`, `aws ec2 terminate-instances`, `aws rds delete-db-instance`, `gcloud compute/sql instances delete`, `az vm delete`, `az group delete`)

   This is solid everyday coverage across real categories, not a 100+-category enterprise policy engine; see "What the guardrails are not" below for the honest limits. Claude Code ships no preset list of blocked commands today; RecallSafe adds one, and pairs it with the local memory and quota tracking below in one lightweight package.
2. **Semantic memory across sessions.** When a session ends, RecallSafe embeds what you actually worked on (locally, with an ONNX model) and stores it as a line of JSON in `~/.recallsafe/memory.jsonl`. When a new session starts in the same working directory, it searches that history by embedding similarity and prints the most relevant past context back into the session. Claude Code's own built-in memory feature stores notes it writes about corrections and preferences; RecallSafe's memory is a different thing: real semantic recall over the actual content of past sessions, not a running list of stated preferences. Use either, or both; they do not conflict.
3. **Quota / cost awareness, with a pacing signal Claude Code itself can't give you.** On `SessionEnd`, RecallSafe reads the session's own transcript file, sums token usage across it, and appends totals to `~/.recallsafe/quota.jsonl`. `recallsafe status` reports today/week totals (UTC) plus, once there's at least one prior full week of history, a pacing line comparing this week's daily rate to your own average. Claude Code's native `/usage` is real-time and tied to your plan limit; RecallSafe adds a persistent local history instead. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the data-source caveat.

Everything is local files under `~/.recallsafe/` plus one hook-registration pass into your agent's config (`~/.claude/settings.json`, `~/.cursor/hooks.json` or an opencode plugin file). No vault, no multi-agent orchestration, no cloud account, and nothing phoning home.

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

## Use the guardrails with other agents (beta)

The guardrail engine does not depend on Claude Code. Quota tracking still does; memory is available to other agents through MCP (next section).

```bash
recallsafe init --agent cursor     # registers a beforeShellExecution hook in ~/.cursor/hooks.json
recallsafe init --agent opencode   # writes a plugin to ~/.config/opencode/plugins/recallsafe.ts
recallsafe init --agent gemini     # registers a BeforeTool hook in ~/.gemini/settings.json
```

Any other agent that can run a command before a shell command executes can call `recallsafe check` directly: it reads the command from stdin and exits with code 2 and the reason on stderr when a rule matches (`--format cursor`, `--format claude` and `--format gemini` read each agent's JSON payload instead).

These adapters follow each tool's documented hook contract and are covered by tests that simulate how the agent calls them. The opencode adapter has been verified inside the real app (opencode 2.6.6 blocked `terraform destroy` and passed a harmless command). They have not yet been verified inside the real Cursor and Gemini CLI apps, so treat those as beta and [report what you see](https://github.com/SimioDev/recallsafe/issues).

## Use the memory from any MCP agent (beta)

`recallsafe mcp` runs a local memory server over the MCP stdio transport, so any agent that speaks MCP (Cursor, opencode, Claude Code, Gemini CLI and others) can read and write the same `~/.recallsafe/memory.jsonl`. It exposes three tools: `recall_memory` (search by meaning, scoped to the current project unless you ask for all projects), `save_memory` and `recent_memory`. Nothing leaves your machine.

```bash
claude mcp add recallsafe -- recallsafe mcp                      # Claude Code
```

```json
{ "mcpServers": { "recallsafe": { "command": "recallsafe", "args": ["mcp"] } } }
```

The JSON above goes in `~/.cursor/mcp.json` for Cursor. In opencode, add `"mcp": { "servers": { "recallsafe": { "type": "local", "command": ["recallsafe", "mcp"] } } }` to `opencode.jsonc`. Outside Claude Code nothing saves notes automatically yet: the agent calls `save_memory` when it decides something is worth keeping, so it helps to ask for it in your agent instructions.

## See it block something

Start a new Claude Code session (hooks only apply going forward) in any directory, and ask it to run a destructive command, for example `terraform destroy` (harmless to try even if `terraform` isn't installed on your machine). You'll see something like:

```
$ terraform destroy
terraform destroy blocked: this can tear down live infrastructure. Run
terraform plan -destroy first and confirm explicitly.
```

The command never runs. Claude Code sees the block message and can explain it or try a different approach. Edit `~/.recallsafe/rules.yaml` (or run `recallsafe rules edit`) to add your own rules, in the same `pattern`/`message` shape.

## How it works

On every Bash command Claude Code is about to run, a `PreToolUse` hook checks it against the rules in `~/.recallsafe/rules.yaml` and blocks on a match. On `SessionStart`, a hook embeds the current working directory and prints back the most relevant past session summaries for it. On `SessionEnd`, a hook finalizes this session's memory entry and records its token usage for `recallsafe status`.

The guardrail matching handles quoting, comments, heredocs, and nested execution (`$(...)`, backticks, `eval`, `bash -c`, `ssh host '...'`, etc.) so a destructive command hidden inside another command is still caught, up to 8 levels of nesting. It is a heuristic layer, not a sandbox: see "What the guardrails are not" below for the honest limits, and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full internals (sequence diagrams, exact masking rules, every known gap).

#### What the guardrails are not

The Bash guardrails are a best-effort heuristic layer meant to catch *accidental* destructive commands typed by an AI agent or a careless human. They are **not** a sandbox, **not** a complete shell parser, and **not** a security boundary against a deliberately adversarial actor who controls the command text. Anyone who wants to get a destructive command past a regex filter can.

Known, accepted gaps (full list in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)): literal text piped into a shell (`echo 'rm -rf /' | sh`; downloads and base64 piped into a shell are blocked, heredocs fed to a shell are inspected), `xargs` argument assembly, running an external script file, variable indirection (`x=rm; $x -rf /`), `mongosh`/`redis-cli` piped/dynamic forms, cloud-CLI release tracks and config-driven invocations, and recursion past 8 levels. If you need a hard boundary, run the agent in a container, VM, or with credentials that cannot do the damage in the first place. Treat RecallSafe's guardrails as a seatbelt, not a lock.

## Requirements

- **Node.js `>=22.12.0`** (pinned in `package.json`'s `engines.node`).
- **No account, no cloud service.** All storage is local files. The *first* time embeddings are needed, `@huggingface/transformers` fetches the `Xenova/all-MiniLM-L6-v2` model file once over the network; after that it's cached and runs fully offline. If that fetch fails or times out, embedding calls resolve to `null` rather than hanging or crashing: memory search then falls back to recency order instead of similarity.
- **What gets written where:**
  - `~/.claude/settings.json`: four hook entries merged in by `recallsafe init` (existing hooks and `statusLine` are left untouched).
  - `~/.cursor/hooks.json`: one `beforeShellExecution` entry, only if you run `recallsafe init --agent cursor` (existing hooks are left untouched).
  - `~/.config/opencode/plugins/recallsafe.ts`: the guardrail plugin, only if you run `recallsafe init --agent opencode`.
  - `~/.gemini/settings.json`: one `BeforeTool` entry, only if you run `recallsafe init --agent gemini` (existing settings and hooks are left untouched).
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

## Found a bug or have an idea?

Open an [issue](https://github.com/SimioDev/recallsafe/issues): a command that should've been blocked and wasn't, a false positive, or a rule category you need. See [CONTRIBUTING.md](CONTRIBUTING.md) for sending a pull request.
