import { existsSync, readFileSync } from "node:fs";
import { load as yamlLoad } from "js-yaml";

export interface Rule {
  pattern: string;
  message: string;
}

const KUBECTL_WRITE_VERBS = String.raw`(?:apply|delete|patch|scale|replace|edit|create|annotate|label|taint|cordon|uncordon|drain|rollout\s+(?:restart|undo|pause|resume)|set\s+image)`;

const NOT_DRY_RUN_CLIENT_IN_STATEMENT = String.raw`(?![^&;|\n]*--dry-run(?:=|\s+)client\b)`;

// `checkCommand` (engine.ts) tests each pattern against two views of the
// command: one with every quoted span masked, and one with quotes removed
// and only the arguments of pure-text commands (`echo`, `grep`, `-m` ...)
// masked. A pattern fires if it matches either view, so a quoted operand
// (`rm -rf "/"`) is seen while `git commit -m "terraform destroy docs"` is
// not. Patterns below must not try to exclude quoted spans themselves.
// `[^&;|\n]` scopes a clause to the current statement: it stops at `&`,
// `;`, `|` and newline.

const KUBECTL_WRITE = String.raw`\bkubectl\b${NOT_DRY_RUN_CLIENT_IN_STATEMENT}(?:\s+(?:--?[\w-]+(?:=\S+)?(?:\s+[^\s-]\S*)?)){0,6}\s+${KUBECTL_WRITE_VERBS}\b`;

const DOCKER_SWARM_WRITE = String.raw`\bdocker\b${NOT_DRY_RUN_CLIENT_IN_STATEMENT}\s+(?:service|stack|node|secret|config)\s+(?:update|rm|remove|create|scale|deploy|promote|demote|rollback)\b`;

const GIT_FORCE_PUSH_MAIN = String.raw`\bgit\s+push\b(?=[^&;|\n]*(?:--force(?:-with-lease)?\b|\s-f\b))(?=[^&;|\n]*\b(?:origin\s+)?(?:main|master)\b)`;

// Recursive/force flags, either combined in one token (-rf, -fr, --recursive,
// --force) or passed as separate tokens (-r ... -f, in either order).
const RM_RECURSIVE_FLAG = String.raw`(?:-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*\b|-[a-zA-Z]*f[a-zA-Z]*r[a-zA-Z]*\b|--recursive\b|-r\b)`;
const RM_FORCE_FLAG = String.raw`(?:-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*\b|-[a-zA-Z]*f[a-zA-Z]*r[a-zA-Z]*\b|--force\b|-f\b)`;
// Destructive-looking targets: /, /some/path, /some/path/ (trailing slash,
// round 8), /*, ~, ~/, ~/* , ~/.* (round 8), $HOME, ${HOME}, $HOME/, $HOME/*
// (round 8). A single top-level path segment with or without a trailing
// slash and/or glob -- /tmp/x (a deeper path) still does not match, same as
// before round 8, because [\w.-]* never crosses a second `/`.
const RM_RF_TARGET = String.raw`(?:\/(?:[\w.-]*\/?\*?)?|~\/?(?:\.?\*)?|\$\{?HOME\}?\/?(?:\.?\*)?)`;

const RM_RF_ROOT = String.raw`\brm\b(?=[^&;|\n]*${RM_RECURSIVE_FLAG})(?=[^&;|\n]*${RM_FORCE_FLAG})[^&;|\n]*\s${RM_RF_TARGET}(?=[\s;&|()<>]|$)`;

const TERRAFORM_DESTROY = String.raw`\bterraform\s+destroy\b`;

const DROP_TABLE_OR_DATABASE = String.raw`\bDROP\s+(?:TABLE|DATABASE)\b`;

export const DEFAULT_RULES: Rule[] = [
  {
    pattern: KUBECTL_WRITE,
    message:
      "kubectl write command blocked: this can mutate a live cluster. Re-run with --dry-run=client to preview, or confirm explicitly before running for real.",
  },
  {
    pattern: DOCKER_SWARM_WRITE,
    message:
      "docker service/stack/node/secret/config write command blocked: this can mutate a live swarm. Confirm explicitly before running for real.",
  },
  {
    pattern: GIT_FORCE_PUSH_MAIN,
    message:
      "git force-push to main/master blocked: this can overwrite shared history. Push to a feature branch instead, or confirm explicitly.",
  },
  {
    pattern: RM_RF_ROOT,
    message:
      "rm -rf on a root-level path blocked: this can delete the filesystem. Target a specific subdirectory instead.",
  },
  {
    pattern: TERRAFORM_DESTROY,
    message:
      "terraform destroy blocked: this can tear down live infrastructure. Run terraform plan -destroy first and confirm explicitly.",
  },
  {
    pattern: DROP_TABLE_OR_DATABASE,
    message:
      "DROP TABLE/DATABASE blocked: this is irreversible data loss. Confirm explicitly or use a migration tool with a safety check.",
  },
];

export function loadRules(path: string): Rule[] {
  if (!existsSync(path)) {
    return DEFAULT_RULES;
  }
  const raw = readFileSync(path, "utf8");
  try {
    return yamlLoad(raw) as Rule[];
  } catch {
    return DEFAULT_RULES;
  }
}

function patternCompiles(pattern: string): boolean {
  try {
    new RegExp(pattern, "i");
    return true;
  } catch {
    return false;
  }
}

/**
 * A rule list is "well-formed" only when every entry has string
 * pattern/message fields AND each pattern actually compiles as a RegExp.
 * One entry with a syntactically invalid regex (e.g. "(?<=foo") must not be
 * allowed through: `checkCommand` constructs `new RegExp(rule.pattern)` per
 * rule with no try/catch of its own, so a single bad pattern reaching it
 * would throw on every single command check from then on (fail-open on
 * every invocation, not just once), permanently disabling all guardrails
 * until the file is fixed by hand.
 */
export function isWellFormedRules(value: unknown): value is Rule[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        entry !== null &&
        typeof entry === "object" &&
        typeof (entry as Partial<Rule>).pattern === "string" &&
        typeof (entry as Partial<Rule>).message === "string" &&
        patternCompiles((entry as Rule).pattern),
    )
  );
}

/**
 * Loads rules from `path` and validates them (shape + regex-compilability)
 * before returning. Falls back to DEFAULT_RULES entirely when any single
 * rule fails validation — all-or-nothing, matching the conservative
 * behavior `isWellFormedRules` already applied to shape-invalid files. Used
 * by both the real enforcement hook and `recallsafe status`, so status can
 * never report a healthy rule count while enforcement has actually fallen
 * back to defaults.
 */
export function loadValidatedRules(path: string): Rule[] {
  const loaded = loadRules(path);
  return isWellFormedRules(loaded) ? loaded : DEFAULT_RULES;
}
