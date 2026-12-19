# Changelog

All notable changes to RecallSafe are listed here, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [semantic versioning](https://semver.org/).

## [0.3.0] - 2026-12-19

### Added
- About 30 new default rules (they were developed after 0.2.0 was published, so this is the first release that ships them): filesystem and disks, permissions, credential destruction, process killing, service management, package registries, plain Docker and Helm, database CLIs, basic AWS, GCP and Azure commands, and extra git safety rules.
- Benchmarks for hook overhead and guardrail coverage: 59 of 59 destructive commands blocked, 0 false positives on 53 safe commands.
- `recallsafe check`, an agent-neutral command that checks one command against your rules. It reads the command from stdin and exits with code 2 and the reason on stderr when a rule matches. `--format cursor` and `--format claude` read each agent's JSON payload.
- Cursor support for the guardrails (beta): `recallsafe init --agent cursor` registers a `beforeShellExecution` hook in `~/.cursor/hooks.json` without touching your existing hooks.
- opencode support for the guardrails (beta): `recallsafe init --agent opencode` writes a plugin that works with both the V1 and V2 plugin APIs.
- New rules: `git push` of `+main` and `:main` refspecs and `--delete` on protected branches, `terraform apply -destroy` and `tofu`, `find` with `-delete` or `-exec rm` on `/` or `~`, and `curl`, `wget` or `base64` piped into a shell.
- A project website with a live guardrail demo, in English, Spanish and French, at [simiodev.github.io/recallsafe](https://simiodev.github.io/recallsafe/).
- Spanish README, contributing guide, issue templates and an architecture document.

### Fixed
- `rm${IFS}-rf${IFS}/` and other `$IFS` spellings of a space are now recognized.
- A heredoc fed to a shell (`bash <<'EOF'`, `cat <<EOF | sh`) is now checked as nested code.
- A destructive command followed by a closing quote, such as inside `python -c "..."` or `perl -e '...'`, is now caught.
- The post-install smoke test and the docs now use `terraform destroy` instead of `rm -rf /`, which is harmless even if the hook is not active.

### Changed
- The guardrail engine is now a tokenizer that understands quotes, comments, heredocs and nested execution (`$(...)`, backticks, `eval`, `bash -c`, `ssh host '...'`) instead of plain regular expressions over raw text. It was built after 0.2.0 was published and ships for the first time here.
- The guardrail checks are shared between the Claude Code hook and `recallsafe check`, so every agent uses the same engine and the same `~/.recallsafe/rules.yaml`.
- Memory and quota tracking remain Claude Code only.

## [0.2.0] - 2026-12-12

### Added
- A pacing signal in `recallsafe status`: this week's daily token rate compared with your own average.

### Changed
- The README now leads with the guardrails and with the fact that everything runs locally.

## [0.1.0] - 2026-11-28

### Added
- First public release: Bash guardrails, local semantic memory across Claude Code sessions, and local token-usage tracking, all stored under `~/.recallsafe/`.
- `recallsafe init`, `status` and `rules edit`.

[0.3.0]: https://github.com/SimioDev/recallsafe/releases/tag/v0.3.0
[0.2.0]: https://github.com/SimioDev/recallsafe/releases/tag/v0.2.0
[0.1.0]: https://github.com/SimioDev/recallsafe/releases/tag/v0.1.0
