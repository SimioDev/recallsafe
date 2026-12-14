# Contributing

Bug reports, false positives/negatives on the guardrails, and feature
suggestions are welcome via [GitHub Issues](https://github.com/SimioDev/recallsafe/issues).
Use the bug report or feature request template, or open a blank issue if
neither fits.

If you found a command that should have been blocked and wasn't (or the
reverse, a safe command that got blocked), include the exact command — that's
the single most useful thing in a guardrail bug report.

## Sending a pull request

1. Fork the repo, create a branch.
2. `npm install`, then `npm test` (builds and runs the full vitest suite) — make sure it's green before and after your change.
3. If you're adding or changing a guardrail rule in `src/guardrails/rules.ts`,
   add both a test that it blocks the destructive case and a test that it
   does *not* block the closest safe-looking lookalike (e.g. the same command
   with `--dry-run`, or targeting a single named resource instead of "all").
   Every existing rule follows this pattern; `tests/guardrails/engine.test.ts`
   has examples.
4. Open the PR against `main` with a short description of what changed and
   why.

No formatting/linting step beyond `tsc` currently; just make sure `npm test`
passes.
