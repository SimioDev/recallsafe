# RecallSafe v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship an installable CLI (`npx recallsafe init`) that gives Claude Code semantic memory across sessions, quota awareness, and configurable guardrails against destructive Bash commands — one coherent install, zero external services.

**Architecture:** A Node/TypeScript CLI exposes `init`/`status`/`rules edit` commands plus hidden `hook <name>` subcommands that Claude Code invokes directly (PreToolUse on Bash, SessionStart, PostToolUse, SessionEnd). `init` merges these into the user's `~/.claude/settings.json` without disturbing existing hooks. All state lives under `~/.recallsafe/` (rules.yaml, memory.jsonl, quota.jsonl) — no server, no account. Memory uses local ONNX embeddings (`@xenova/transformers`) for real semantic recall; guardrails use a regex rule engine seeded with defaults and fully user-editable.

**Tech Stack:** Node.js + TypeScript, `@xenova/transformers` (local embeddings), `js-yaml` (rules file), `vitest` (tests), npm distribution.

**Spec:** `docs/superpowers/specs/2026-11-25-recallsafe-design.md`

## Global Constraints

- No external services, APIs, or accounts — everything local under `~/.recallsafe/`.
- Guardrails v1 scope: Bash commands only (regex matching), no structured/MCP tool-call rules.
- Must never touch or overwrite the user's existing `statusLine` config.
- `init` must be idempotent and must never remove or duplicate the user's pre-existing hooks.
- Repo and npm package publish under the personal GitHub account only (local git identity already set: `user.name=SimioDev`, `user.email=nestcdev@gmail.com`).
- README benchmarks must come from an actual run of the benchmark scripts, never invented numbers.

## Review Focus

- Fresh machine with no `~/.claude/settings.json` at all — `init` must create it, not assume it exists.
- User already has their own hook on the same event (e.g. their own PreToolUse Bash hook) — the merge must add alongside it, never replace or drop it.
- No network / embedding model download fails on first run — memory features must degrade (skip semantic search) without crashing the hook or breaking the user's Claude Code session.
- Guardrail regex false-positives on a benign command that merely contains a destructive-looking substring (e.g. a string literal with the word "delete" in it) — defaults must use real word/command boundaries.
- A slow first-run model download must not hang the hook indefinitely — Claude Code hooks have timeouts; a slow embed must fail fast/skip rather than block the user's turn.

---

## Task 1: Project scaffold

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`
- Create: `src/cli.ts`
- Test: `tests/cli.test.ts`

**Interfaces:**
- Produces: `bin` entry `recallsafe` → `dist/cli.js`; `main()` in `src/cli.ts` reading `process.argv`.

- [ ] **Step 1: Write the failing test** — `tests/cli.test.ts` asserts running `main(["--version"])` returns/prints the version from `package.json`.
- [ ] **Step 2: Run test, verify it fails** (`npx vitest run tests/cli.test.ts`) — expected FAIL, `main` not defined.
- [ ] **Step 3: Implement `main(argv: string[]): void` in `src/cli.ts`** — minimal argv router; `--version` prints `package.json` version and returns.
- [ ] **Step 4: Run test, verify it passes.**
- [ ] **Step 5: Commit.** `git commit -m "feat: project scaffold and cli entry"`

## Task 2: Settings merge utility

**Files:**
- Create: `src/config/settingsMerge.ts`
- Test: `tests/config/settingsMerge.test.ts`

**Interfaces:**
- Produces: `mergeHookEntry(settings: object, event: string, matcher: string, command: string): object` — pure function, returns a new settings object with the hook appended under `hooks[event]`, adding a new matcher group if none matches, appending to an existing matcher's `hooks` array if one does, and never touching other events/matchers. Must be idempotent: calling it twice with identical args yields the same result as once.

- [ ] **Step 1: Write failing tests** covering: (a) empty `{}` settings → hook added under new `hooks[event]`; (b) settings with an unrelated existing hook on the same event/different matcher → both present after merge; (c) settings with the *same* matcher already present → not duplicated; (d) calling twice in a row is a no-op on the second call.
- [ ] **Step 2: Run tests, verify all fail.**
- [ ] **Step 3: Implement `mergeHookEntry`.**
- [ ] **Step 4: Run tests, verify all pass.**
- [ ] **Step 5: Commit.**

## Task 3: Paths/config module

**Files:**
- Create: `src/config/paths.ts`
- Test: `tests/config/paths.test.ts`

**Interfaces:**
- Consumes: none.
- Produces: `getRecallSafeDir(): string` (reads `$HOME`, returns `~/.recallsafe`); `ensureInitialized(): void` (creates the dir, writes `rules.yaml` with `DEFAULT_RULES` from Task 4 if missing, creates empty `memory.jsonl`/`quota.jsonl` if missing — never overwrites files that already exist).

- [ ] **Step 1: Write failing tests** — using a temp `$HOME` (set via `process.env.HOME` in the test), assert `ensureInitialized()` creates all three paths; assert calling it twice does not overwrite an already-edited `rules.yaml`.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit.**

## Task 3b: Real YAML support for rules file (inserted during execution — see ledger ruling)

**Files:**
- Modify: `src/guardrails/rules.ts` (`loadRules`)
- Modify: `src/config/paths.ts` (`ensureInitialized`'s default-write)
- Modify: `package.json` (add `js-yaml` + `@types/js-yaml`, via `npm install --legacy-peer-deps`)
- Test: `tests/guardrails/engine.test.ts`, `tests/config/paths.test.ts`

**Interfaces:**
- `loadRules(path: string): Rule[]` — same signature, now parses real YAML via `js-yaml`'s `load()` instead of `JSON.parse`. Malformed/missing file still falls back to `DEFAULT_RULES` exactly as before (same tested behavior, different parser).
- `ensureInitialized()`'s default write now serializes `DEFAULT_RULES` via `js-yaml`'s `dump()` with a short explanatory comment header prepended as a raw string (e.g. `# RecallSafe guardrail rules — edit freely, add comments, see README\n` + the dumped YAML), so the shipped default file actually demonstrates the "you can add comments" promise.

- [ ] **Step 1: Write failing tests** — `loadRules` test: write a real `.yaml` file containing a `#` comment line and valid YAML list syntax (not JSON-shaped), assert it parses into the expected `Rule[]` (this is the regression test proving the original defect — JSON.parse would have thrown or misparsed on this exact fixture); `ensureInitialized` test: after a fresh call, read the written `rules.yaml` and assert it contains a `#` comment line (proving the default output is genuinely commentable YAML, not JSON-with-a-.yaml-extension).
- [ ] **Step 2: Run tests, verify fail** (current `JSON.parse`-based `loadRules` throws on the commented fixture; current `ensureInitialized` writes JSON with no comment line).
- [ ] **Step 3: `npm install js-yaml @types/js-yaml --save --legacy-peer-deps`** (remember the known npm 10.9.9 arborist bug noted in Task 1 — this flag is required). Implement `loadRules` with `yaml.load()`, implement the commented default-write in `ensureInitialized`.
- [ ] **Step 4: Run tests, verify pass. Run the full suite once to confirm nothing else broke** (both `rules.ts` and `paths.ts` are already-reviewed modules from completed tasks — a regression here would be a real breakage, check carefully).
- [ ] **Step 5: Commit** (`fix: parse and write real YAML for the rules file`, no Co-Authored-By).

## Task 4: Guardrails default rules + engine

**Files:**
- Create: `src/guardrails/rules.ts` (exports `DEFAULT_RULES: Rule[]`, `loadRules(path: string): Rule[]`)
- Create: `src/guardrails/engine.ts` (exports `checkCommand(rules: Rule[], command: string): string | null`)
- Test: `tests/guardrails/engine.test.ts`

**Interfaces:**
- `Rule = { pattern: string; message: string }` (pattern is a regex source string).
- Produces: `checkCommand` — returns the matching rule's `message` on the first match, `null` if none match.

`DEFAULT_RULES` seed list (exact patterns, generalized from the ones verified live today in `subagent-guard.py`): `kubectl ... (apply|delete|patch|scale|replace|edit|create|annotate|label|taint|cordon|uncordon|drain|rollout restart/undo/pause/resume|set image)`, `docker (service|stack|node|secret|config) (update|rm|remove|create|scale|deploy|promote|demote|rollback)`, `git push --force` / `-f` to `main`/`master`, `rm -rf /` (or unquoted root-ish path), `terraform destroy`, `DROP (TABLE|DATABASE)`. Each must exclude `--dry-run=client` the same way the verified fix does today.

- [ ] **Step 1: Write failing tests** — one per default rule: a command that should block (assert message returned) and a close non-destructive variant that should pass (assert `null`), e.g. `kubectl get pods` passes, `kubectl apply -f x.yaml` blocks, `kubectl apply -f x.yaml --dry-run=client` passes; a benign command containing the word "delete" as a string literal (e.g. `echo "please delete nothing"`) must pass.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement `DEFAULT_RULES`, `loadRules`, `checkCommand`.**
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit.**

## Task 5: PreToolUse Bash hook handler

**Files:**
- Create: `src/hooks/preToolUseBash.ts`
- Test: `tests/hooks/preToolUseBash.test.ts`

**Interfaces:**
- Consumes: `checkCommand` from Task 4, `loadRules`/`getRecallSafeDir` from Tasks 3-4.
- Produces: `handlePreToolUseBash(payloadJson: string): { exitCode: 0 | 2; stderr?: string }` — pure function taking the raw stdin JSON string Claude Code sends (`{tool_input:{command}}`), so it's testable without spawning a process. `src/cli.ts`'s `hook pretooluse-bash` subcommand reads real stdin and calls this, then sets `process.exitCode` and writes to `process.stderr` accordingly.

- [ ] **Step 1: Write failing tests** — feed a JSON string with a destructive command, assert `{exitCode: 2, stderr: <rule message>}`; feed a safe command, assert `{exitCode: 0}`; feed malformed JSON, assert `{exitCode: 0}` (never block on internal failure, matches the verified behavior of today's hook).
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement `handlePreToolUseBash`.**
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit.**

## Task 6: `recallsafe init` command

**Files:**
- Create: `src/commands/init.ts`
- Test: `tests/commands/init.test.ts`

**Interfaces:**
- Consumes: `ensureInitialized` (Task 3), `mergeHookEntry` (Task 2).
- Produces: `runInit(settingsPath: string): void` — reads the JSON at `settingsPath` (or `{}` if the file doesn't exist), merges in the 4 hook entries (`PreToolUse`/Bash → `recallsafe hook pretooluse-bash`, `SessionStart` → `recallsafe hook session-start`, `PostToolUse` → `recallsafe hook post-tool-use`, `SessionEnd` → `recallsafe hook session-end`), writes the result back, and calls `ensureInitialized()`.

- [ ] **Step 1: Write failing tests** covering the two Review Focus cases: (a) no file at `settingsPath` → file is created with all 4 hooks and valid JSON; (b) a fixture settings file with the user's own pre-existing `PreToolUse`/`Bash` hook (different command) → after `runInit`, both the user's hook and recallsafe's are present in that matcher's `hooks` array, nothing else in the fixture changed; (c) running `runInit` twice → second run doesn't duplicate any entry.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement `runInit`.**
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit.**

## Task 7: Embeddings module

**Files:**
- Create: `src/memory/embeddings.ts`
- Test: `tests/memory/embeddings.test.ts`

**Interfaces:**
- Produces: `embed(text: string): Promise<number[] | null>` — wraps `@xenova/transformers` feature-extraction pipeline (model: a small quantized sentence-embedding model), returns `null` (never throws) if the model can't be loaded (no network on first run, per Review Focus) instead of blocking.
- Produces: `cosineSimilarity(a: number[], b: number[]): number`.

- [ ] **Step 1: Write failing tests** — `cosineSimilarity` with known vectors gives the expected value; `embed` on two similar sentences ("kubectl patch rollout issue" / "fixed a kubectl rollout bug") yields higher `cosineSimilarity` than against an unrelated sentence ("recipe for chocolate cake") — a real semantic assertion, run against the actual local model (mark this test as allowed to be slower/first-run-downloads-once); simulate the "model unavailable" path (e.g. point the pipeline loader at an invalid cache dir via an injectable loader param) and assert `embed` resolves to `null`, not a throw.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement `embed`, `cosineSimilarity`**, with an injectable pipeline-loader parameter so the "unavailable" path is testable without actually faking network failure.
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit.**

## Task 8: Memory store

**Files:**
- Create: `src/memory/store.ts`
- Test: `tests/memory/store.test.ts`

**Interfaces:**
- Consumes: `embed`, `cosineSimilarity` (Task 7).
- `MemoryEntry = { timestamp: string; cwd: string; text: string; embedding: number[] | null }`.
- Produces: `appendEntry(path: string, entry: MemoryEntry): void` (appends one JSON line); `search(path: string, queryEmbedding: number[] | null, opts: { cwd?: string; topK: number }): MemoryEntry[]` (reads all entries, filters by `cwd` if given and any match exists, ranks by `cosineSimilarity` descending when `queryEmbedding` is non-null, else falls back to most-recent-first).

- [ ] **Step 1: Write failing tests** — append 3 entries to a temp file (2 same `cwd` with related embeddings, 1 different `cwd` with an unrelated embedding); `search` with the related query embedding and matching `cwd` returns the related entry first; `search` with `queryEmbedding: null` falls back to recency order without throwing.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement `appendEntry`, `search`.**
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit.**

## Task 9: SessionStart hook handler (memory injection)

**Files:**
- Create: `src/hooks/sessionStart.ts`
- Test: `tests/hooks/sessionStart.test.ts`

**Interfaces:**
- Consumes: `embed`, `search` (Tasks 7-8).
- Produces: `handleSessionStart(cwd: string, memoryPath: string): Promise<string>` — returns the text to print to stdout (empty string if no entries found or embedding unavailable — never throws).

- [ ] **Step 1: Write failing tests** — with a pre-seeded memory file containing an entry for the same `cwd`, assert the returned string contains that entry's text; with an empty memory file, assert the returned string is `""`.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement `handleSessionStart`.** `src/cli.ts`'s `hook session-start` subcommand calls it with the real cwd and prints the result.
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit.**

## Task 10: PostToolUse capture + SessionEnd finalize

**Files:**
- Create: `src/hooks/postToolUse.ts`, `src/hooks/sessionEnd.ts`
- Test: `tests/hooks/postToolUse.test.ts`, `tests/hooks/sessionEnd.test.ts`

**Interfaces:**
- Consumes: `appendEntry`, `embed`.
- Produces: `recordAction(bufferPath: string, toolName: string, detail: string): void` (appends one truncated line, same 60-char truncation convention already verified in today's `agent-status-hook.py`); `finalizeSession(bufferPath: string, memoryPath: string, cwd: string): Promise<void>` (reads the buffer, joins lines, embeds the joined text, `appendEntry`s one `MemoryEntry`, deletes the buffer file).

- [ ] **Step 1: Write failing tests** — `recordAction` called 3 times appends 3 correctly-truncated lines; `finalizeSession` on a 3-line buffer produces exactly one new memory entry whose `text` contains all 3 lines joined, and removes the buffer file afterward.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement both functions.**
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit.**

## Task 10b: Wire hook subcommands into cli.ts (inserted during execution — see ledger ruling)

**Files:**
- Modify: `src/cli.ts`
- Test: `tests/cli.test.ts`

**Interfaces:**
- Consumes: `handlePreToolUseBash(payloadJson: string)` (Task 5), `handleSessionStart(cwd, memoryPath): Promise<string>` (Task 9), `recordAction`/`finalizeSession` (Task 10) — use their exact signatures as already committed, do not redesign them.
- Produces: `main(argv)` grows a `hook <name>` branch dispatching to one of the four subcommands below. Each subcommand reads the full stdin stream synchronously as a single string before calling its handler — do not parse incrementally.

- [ ] **Step 1: Write failing tests** — one per subcommand, invoking `main(["hook", "<name>"])` with a mocked/injected stdin source (inject a readable stream or a stdin-reader function parameter into `main`/the hook dispatcher so it's testable without real process.stdin — follow whatever pattern is cleanest given how `main` is already structured from Task 1) and asserting: `pretooluse-bash` with a destructive command sets `process.exitCode` to 2 and writes the rule message to stderr; `pretooluse-bash` with a safe command sets exit 0; `session-start` prints `handleSessionStart`'s return value to stdout, called with the real `cwd` field from the stdin payload (or `process.cwd()` if absent — check what the real SessionStart hook payload shape from Claude Code's docs/your own earlier investigation in Task 7's `debug-hook-payload` work actually sends, if that exists yet, otherwise document the assumption); `post-tool-use` and `session-end` call their respective Task 10 functions with paths derived from `getRecallSafeDir()` (Task 3) and a session-id-keyed buffer file (whatever key Task 10 already established for separating concurrent sessions' buffers).
- [ ] **Step 2: Run tests, verify fail.**
- [ ] **Step 3: Implement the `hook <name>` dispatch in `src/cli.ts`.** Each branch is a thin read-stdin → call-handler → print/exit wrapper; no new business logic here, just wiring.
- [ ] **Step 4: Run tests, verify pass. Run the full suite once.**
- [ ] **Step 5: Commit** (`feat: wire hook subcommands into the cli entry point`, no Co-Authored-By).

## Task 11: Quota tracker

**Files:**
- Create: `src/quota/tracker.ts`
- Create: `src/commands/debugHookPayload.ts` (dumps a raw hook payload to a file — the research tool for discovering Claude Code's real usage-reporting shape during this task)
- Test: `tests/quota/tracker.test.ts`

**Interfaces:**
- Produces: `recordUsage(path: string, rawPayload: object): void` (best-effort extraction of any `usage`-shaped fields present — `input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`, matching the shape already confirmed today in `claude -p --output-format json`; unrecognized shapes are stored as-is without crashing); `getQuotaSummary(path: string): { todayTokens: number; weekTokens: number }`.

- [ ] **Step 1: Write failing tests** — feed a synthetic payload with the confirmed field names, assert `getQuotaSummary` sums them correctly for "today"; feed entries with timestamps outside the current week, assert they're excluded from `weekTokens`.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement `recordUsage`, `getQuotaSummary`, and the `debugHookPayload` command** (run it manually once against a real Claude Code hook during this task to confirm the real payload shape matches the assumption above; if it doesn't, adjust the extraction before moving on — this is the explicitly-deferred research step from the spec).
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit.**

## Task 12: `recallsafe status` command

**Files:**
- Create: `src/commands/status.ts`
- Test: `tests/commands/status.test.ts`

**Interfaces:**
- Consumes: memory store read, `getQuotaSummary`, `loadRules`.
- Produces: `runStatus(): string` — formatted summary: memory entry count + most recent entry's timestamp/cwd, today/week quota totals, loaded guardrail rule count.

- [ ] **Step 1: Write failing test** — seed temp `~/.recallsafe/*` files with known counts, assert the returned string contains the expected numbers.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement `runStatus`.**
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit.**

## Task 13: `recallsafe rules edit` command

**Files:**
- Create: `src/commands/rulesEdit.ts`
- Test: `tests/commands/rulesEdit.test.ts`

**Interfaces:**
- Produces: `runRulesEdit(editorEnv: string | undefined, rulesPath: string, spawner: (cmd: string, args: string[]) => void): void` — calls `spawner($EDITOR, [rulesPath])` if `editorEnv` is set, otherwise prints `rulesPath`.

- [ ] **Step 1: Write failing tests** — with a fake `editorEnv` and a recording `spawner` stub, assert it's called with the right args; with `editorEnv` undefined, assert `rulesPath` is printed instead.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement `runRulesEdit`.**
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit.**

## Task 13b: Wire init/status/rules-edit into cli.ts (inserted during execution — see ledger ruling)

**Files:**
- Modify: `src/cli.ts`
- Test: `tests/cli.test.ts`

**Interfaces:**
- Consumes: `runInit(settingsPath: string): void` (Task 6), `runStatus(): string` (Task 12), `runRulesEdit(editorEnv: string | undefined, rulesPath: string, spawner: (cmd: string, args: string[]) => void): void` (Task 13) — use their exact already-committed signatures, do not redesign them.
- Produces: `main(argv)` grows three top-level branches: `init` → calls `runInit` with the real `~/.claude/settings.json` path and prints a short confirmation; `status` → calls `runStatus()` and prints its return value; `rules edit` → calls `runRulesEdit(process.env.EDITOR, join(getRecallSafeDir(), "rules.yaml"), realSpawner)`, where `realSpawner` is a thin wrapper over `node:child_process`'s `spawnSync` (synchronous, inherits stdio so an interactive editor works).

- [ ] **Step 1: Write failing tests** — one per subcommand, invoking `main(["init"])`/`main(["status"])`/`main(["rules", "edit"])` with injected dependencies (follow `tests/cli.test.ts`'s existing pattern for injecting collaborators, same as the `hook` branches use `readStdin`): `init` test asserts `runInit` is called with the real settings path (inject a settings-path override or spy on the module, whichever the existing test file's pattern supports) and prints a confirmation; `status` test asserts the printed output equals `runStatus()`'s return value; `rules edit` test asserts `spawnSync`-equivalent is invoked with `process.env.EDITOR` when set, and the rules path is printed when it's not (reuse the exact two cases already proven in Task 13's own test, now exercised through `main` end-to-end).
- [ ] **Step 2: Run tests, verify fail.**
- [ ] **Step 3: Implement the three branches in `src/cli.ts`.** Each branch is a thin wiring call — no new business logic. Update the `Usage:` fallback message to list all 5 real subcommands (`init`, `status`, `rules edit`, `--version`, and note `hook <name>` is internal/hidden).
- [ ] **Step 4: Run tests, verify pass. Run the full suite once.**
- [ ] **Step 5: Commit** (`feat: wire init/status/rules-edit commands into the cli entry point`, no Co-Authored-By).

## Task 14: Benchmark scripts

**Files:**
- Create: `benchmarks/hook-overhead.ts`, `benchmarks/guardrail-coverage.ts`
- Test: `tests/benchmarks/smoke.test.ts`

**Interfaces:**
- Produces: `runHookOverheadBenchmark(iterations: number): { medianMs: number; p95Ms: number }` (times N calls to `handlePreToolUseBash` with a safe command); `runGuardrailCoverageBenchmark(destructiveSamples: string[], safeSamples: string[]): { blockedCount: number; falsePositiveCount: number; total: number }`. Both also write a JSON report to `benchmarks/report.json` when run via their CLI entry (`npm run bench`).

- [ ] **Step 1: Write failing smoke test** — both functions run against small fixed sample lists and return objects with the expected keys and sane types (not asserting specific performance numbers — those get measured for real, once, for the README).
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement both benchmark functions** and a `npm run bench` script that runs them and writes `benchmarks/report.json`.
- [ ] **Step 4: Run tests, verify pass. Then run `npm run bench` for real** and keep `benchmarks/report.json` — its numbers are what Task 15's README uses.
- [ ] **Step 5: Commit** (including the real `benchmarks/report.json` from this run).

## Task 14b: CLI UX polish — help menu, colored output, friendly confirmations (inserted during execution — see ledger ruling)

**Files:**
- Modify: `src/cli.ts`
- Modify: `package.json` (add `picocolors`, via `npm install --legacy-peer-deps` — mature, ~1KB, zero-dependency, widely-adopted ANSI color library, not a TUI framework)
- Test: `tests/cli.test.ts`

**Interfaces:**
- Consumes: nothing new from other modules — this task only touches how `main()` formats what it already prints/computes.
- Produces: `main(argv)` with no arguments (or `--help`/`-h`) prints a clear command menu: tool name, one-line description, and a list of the 5 real subcommands (`init`, `status`, `rules edit`, `--version`, `--help`) each with a short description — replaces today's bare `"Usage: recallsafe --version"` + exit 1. The `init` branch's confirmation message lists what was actually done in plain language (settings merged, `~/.recallsafe/` initialized) instead of a silent return. Destructive-guardrail stderr output (from the existing `pretooluse-bash` hook branch) and any new user-facing error paths use color (red for blocked/error, green for success, yellow for warnings) via `picocolors`, applied only at the print site — never inside already-reviewed pure functions like `checkCommand`/`runInit`/`runStatus` (color is a presentation concern, those functions keep returning plain strings).

- [ ] **Step 1: Write failing tests** — `main([])` and `main(["--help"])` both print the command menu and `process.exitCode` stays `0` (not an error); `main(["init"])`'s printed confirmation contains readable text (not just "done"); verify color codes are present only when `process.stdout.isTTY`-style detection would allow it, OR keep it simple and always emit ANSI codes (picocolors itself auto-detects TTY/`NO_COLOR`/CI and no-ops to plain text otherwise — if so, no extra branching needed in `cli.ts`, just call `pc.green(...)` etc. directly and let the library's own detection handle non-TTY output; confirm this is really how `picocolors` behaves before relying on it, and write the assertion against the plain-text fallback case, not the ANSI-coded one, since tests run non-interactively).
- [ ] **Step 2: Run tests, verify fail.**
- [ ] **Step 3: Implement the help/menu branch and the friendlier confirmation strings.** Thin presentation layer only — no new business logic, no interactive prompts/menus (arrow-key navigation, multi-select, etc. are explicitly out of scope: this tool's "zero-friction install" goal is served by clear static text, not an interactive wizard that adds dependency weight and complexity disproportionate to a 5-command CLI).
- [ ] **Step 4: Run tests, verify pass. Run the full suite once.**
- [ ] **Step 5: Commit** (`feat: friendlier CLI help menu and colored output`, no Co-Authored-By).

## Task 15: README

**Files:**
- Create: `README.md`
- Modify: none

**Interfaces:**
- Consumes: `benchmarks/report.json` from Task 14 (real numbers only, never invented).

- [ ] **Step 1: Write the README** — what RecallSafe does in plain language (the 3 pillars), install/quickstart (`npx recallsafe init`), a Mermaid diagram for each of the 3 flows (guardrail check on PreToolUse, SessionStart memory injection, quota recording), a benchmarks section quoting the exact numbers from `benchmarks/report.json`, and the guardrails/memory/quota config file locations.
- [ ] **Step 2: Verify every number quoted in the benchmarks section matches `benchmarks/report.json` exactly** (manual check, this is the test for a docs task).
- [ ] **Step 3: Commit.**

## Task 15c: Wire live rules.yaml into guardrail enforcement (inserted during execution — see ledger ruling, security-relevant)

**Files:**
- Modify: `src/hooks/preToolUseBash.ts`
- Modify: `README.md` (guardrail diagram/prose: correct `checkCommand(DEFAULT_RULES or rules.yaml, ...)` to describe the real, now-fixed call)
- Test: `tests/hooks/preToolUseBash.test.ts`

**Interfaces:**
- Consumes: `loadRules(path: string): Rule[]` (Task 3b/4, already-reviewed, do not modify — confirm its documented fallback-to-`DEFAULT_RULES`-on-missing/unreadable-file behavior still holds by reading its current implementation before relying on it).
- Produces: `handlePreToolUseBash(payloadJson: string)` (same signature, no change) now sources its rule list via `loadRules(join(getRecallSafeDir(), "rules.yaml"))` instead of the hardcoded `DEFAULT_RULES` import.

**Why this matters:** `src/hooks/preToolUseBash.ts` currently calls `checkCommand(DEFAULT_RULES, command)` — the hardcoded default list, never the user's real `~/.recallsafe/rules.yaml`. `loadRules`'s only real caller anywhere is `src/commands/status.ts`, purely for a rule count. This means `recallsafe rules edit` — the entire point of making the rules file hand-editable — currently has zero effect on what commands actually get blocked. This is the "configurable guardrails" pillar being non-functional for any real customization, found during Task 15's review.

- [ ] **Step 1: Write failing tests** — feed `handlePreToolUseBash` a payload where a temp `$HOME/.recallsafe/rules.yaml` contains a *custom* rule not in `DEFAULT_RULES` (e.g. block a project-specific command), assert the custom rule actually blocks (this is the regression test proving the real defect — today this would pass through as `exitCode: 0` since the custom rule is never loaded); separately assert the existing default-rules behavior (e.g. `kubectl apply` still blocks) is unchanged when no rules.yaml exists yet (missing-file fallback to `DEFAULT_RULES` still works, per `loadRules`'s own already-tested contract).
- [ ] **Step 2: Run tests, verify fail** (the new custom-rule test must fail against current code — confirms this is a real, demonstrable defect, not a hypothetical one).
- [ ] **Step 3: Implement.** Swap the hardcoded `DEFAULT_RULES` import for a `loadRules(join(getRecallSafeDir(), "rules.yaml"))` call inside `handlePreToolUseBash`. Keep it simple — no caching/memoization beyond what's already proportionate for a per-invocation CLI hook (this runs once per Bash tool call as a fresh process already, so there's no long-lived state to manage).
- [ ] **Step 4: Run tests, verify pass. Run the full suite once** (this touches an already-reviewed hot-path function with full Task 5 test coverage — check nothing there regresses).
- [ ] **Step 5: Update README's guardrail diagram and prose** to describe the real (now-true) call, and remove/adjust any wording that previously implied this already worked if it overclaimed.
- [ ] **Step 6: Commit** (`fix: load real rules.yaml for guardrail enforcement instead of hardcoded defaults`, no Co-Authored-By).

## Task 15b: Wire quota recording from SessionEnd transcript parsing (inserted during execution — see ledger ruling)

**Files:**
- Create: `src/quota/transcript.ts`
- Modify: `src/cli.ts` (the existing `hook session-end` branch)
- Modify: `README.md` (quota section: document the real data source and its fragility caveat)
- Test: `tests/quota/transcript.test.ts`

**Interfaces:**
- Consumes: `recordUsage(path: string, rawPayload: object): void` (Task 11, already-reviewed, do not modify).
- Produces: `sumTranscriptUsage(transcriptPath: string): { input_tokens: number; output_tokens: number; cache_creation_input_tokens: number; cache_read_input_tokens: number }` — reads the session transcript JSONL file (one JSON object per line), extracts each assistant-turn entry's `usage` sub-object (best-effort/duck-typed field access per entry — malformed lines, lines with no `usage`, or an unreadable/missing file must all degrade to contributing zero, never throw, matching Task 11's own "unrecognized shapes, never crash" philosophy), and sums each of the 4 fields across every entry found.

- [ ] **Step 1: Get a real transcript file to verify the actual per-line schema before writing to an assumption.** Find a real transcript JSONL under `~/.claude/projects/*/*.jsonl` from an actual past Claude Code session (your own working directory's project history is a legitimate real sample) and inspect several lines to confirm where `usage` actually lives in an assistant-turn entry (likely nested under a `message` key, following the Anthropic Messages API shape — but confirm against a real file, do not assume). Document the real line shape you found in your report.
- [ ] **Step 2: Write failing tests** — a fixture `.jsonl` file (written by the test, not a real user's file) with 2-3 lines shaped like what you found in Step 1 (mix of assistant-turn entries with `usage` and other entry types without one, plus one malformed/non-JSON line), asserting `sumTranscriptUsage` sums only the real `usage` fields correctly and does not throw on the malformed line or a missing file.
- [ ] **Step 3: Run tests, verify fail.**
- [ ] **Step 4: Implement `sumTranscriptUsage`.** Wire it into `src/cli.ts`'s existing `hook session-end` branch: alongside the existing `finalizeSession(...)` call (inside the same `try { } catch {}` fail-open block, or its own — your call, but it must not let a transcript-parsing failure crash or block the existing memory-finalize behavior), read the payload's `transcript_path` field (add it to the `HookPayload` interface, same pattern as the existing `cwd`/`session_id` fields) and call `recordUsage(join(getRecallSafeDir(), "quota.jsonl"), { usage: sumTranscriptUsage(transcriptPath) })` when `transcript_path` is present.
- [ ] **Step 5: Run tests, verify pass. Run the full suite once.**
- [ ] **Step 6: Update README's quota section** to describe the real mechanism (SessionEnd reads the transcript, sums usage, writes quota.jsonl) and its real caveat (the transcript's line format is internal to Claude Code and can change between versions — this is the same caveat Claude Code's own docs give for this technique, cite it plainly, don't hide it).
- [ ] **Step 7: Commit** (`feat: wire quota recording from SessionEnd transcript parsing`, no Co-Authored-By).

---

## Self-Review

**Spec coverage:** Goal 1 (memory) → Tasks 7-10; Goal 2 (quota) → Task 11; Goal 3 (guardrails) → Tasks 4-5; Goal 4 (zero-friction install) → Tasks 2-3, 6; Goal 5 (README+evidence) → Tasks 14-15. All 5 goals covered. Non-goals/anti-goals respected: no vault dependency, no multi-agent orchestration, no cloud/account (all storage is local files), no silent blocking (Task 4/5 always return a message).

**Step scan:** done — each test step names exact assertions, each code step names exact signatures; no "handle edge cases"-style filler steps.

**Type consistency:** `Rule`, `MemoryEntry` types defined once (Tasks 4, 8) and reused by name in every later task that touches them; hook subcommand names (`pretooluse-bash`, `session-start`, `post-tool-use`, `session-end`) fixed in Task 6 and match the handler functions named in Tasks 5/9/10.

**Review Focus coverage:** fresh-machine case → Task 6 step 1a; pre-existing same-event hook → Task 6 step 1b; no-network embedding degradation → Task 7 step 1's third assertion; guardrail false positive → Task 4 step 1's benign-string case; hook-never-hangs → covered by Task 7's `embed` never throwing/blocking and Task 9 returning `""` rather than waiting — flagged here as the one weaker spot: no task adds an explicit *timeout* around the embedding call itself. **Fix:** Task 7's `embed` implementation step now includes wrapping the pipeline call with a short internal timeout (e.g. `Promise.race` against a few-second timer) that resolves to `null` on timeout, same as the no-network path.

**Proportion:** 15 tasks for a 5-goal, 3-pillar CLI tool is proportionate to the spec; no task reproduces a full implementation, each gives signature + test names only.
