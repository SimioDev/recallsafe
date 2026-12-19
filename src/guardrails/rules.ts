import { existsSync, readFileSync } from "node:fs";
import { load as yamlLoad } from "js-yaml";

export interface Rule {
  pattern: string;
  message: string;
  // Opts this one rule out of `checkCommand`'s default case-insensitive
  // compilation (engine.ts round 10/11 docstring). Only set this when a
  // real-world distinction actually depends on letter case (git's `-D` vs
  // `-d`); every other rule here relies on matching case-insensitively to
  // catch more real invocations, so leave this unset unless you have the
  // same kind of case-sensitive-by-definition flag.
  caseSensitive?: boolean;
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

// Shared across every git rule below that needs "is this flag/word present
// somewhere in the current statement", scoped the same way `[^&;|\n]` scopes
// a clause (see the top-of-file comment). Requiring the flag's leading `-`
// to sit right after the start of the region, whitespace, a statement
// separator or an opening paren/backtick -- not just "not preceded by
// another dash" (the `(?<!-)` convention `DOCKER_ALL_FLAG` et al. use above)
// -- rules out two things that convention misses: the second dash of an
// unrelated `--long-option` (already handled by `(?<!-)` too), AND an
// internal hyphen inside a long option's own spelling or its `=value`
// (`--dry-run`, `--exclude=no-sync`), which `(?<!-)` alone does not rule out
// because the character immediately before that inner hyphen is a letter,
// not a dash. Found live while building the `git clean` dry-run exclusion
// below: without this stricter boundary, `--exclude=no-sync` or even
// `--dry-run` itself produced a short-flag match for "contains n" starting
// mid-word, which is harmless for a presence check but, for an EXCLUSION
// clause specifically, can falsely exempt a genuinely destructive command.
const GIT_SHORT_FLAG_BOUNDARY = String.raw`(?:^|[\s;&|()<>])`;

// Reused by GIT_FORCE_PUSH_MAIN and GIT_BRANCH_FORCE_DELETE_PROTECTED below
// so both rules agree on what counts as a protected branch: `main`/`master`
// (the original force-push list) extended with `develop` and a
// `release/<name>` pattern, the same convention most git-flow-style
// branching models protect. `GIT_SHORT_FLAG_BOUNDARY` is reused here, before
// the name, for the same boundary reasoning as above even though a branch
// name is not a `-`flag; combined with a required separator/end-of-statement
// after it, this fixes a real false-positive the original list always had as
// a bare `\b(?:main|master)\b`: `\b` is just a word/non-word transition, and
// a hyphen or slash is a non-word character, so `fix-main-typo` and
// `feature/main-cleanup` both contain a `\b`-delimited "main" segment and
// were wrongly blocked. An optional `(?:[\w.-]+\/)?` prefix also lets a
// remote-tracking form (`origin/main`, `upstream/release/1.2`) count, which
// plain `git branch -D` does not take but `git branch -D -r <ref>` does.
const GIT_PROTECTED_BRANCH_NAMES = String.raw`(?:main|master|develop|release\/[\w.-]+)`;
const GIT_PROTECTED_BRANCH_REF = String.raw`${GIT_SHORT_FLAG_BOUNDARY}(?:[\w.-]+\/)?${GIT_PROTECTED_BRANCH_NAMES}(?=[\s;&|()<>]|$)`;

// Force-push flag spellings: `--force`, `--force-with-lease` (with or
// without a `=<refspec>` value, which a trailing `\b` after "lease" allows),
// or any short-flag cluster containing `f` (`-f`, `-fu`, `-uf`, ...). The
// cluster form was a real gap in the original pattern, which only matched a
// standalone `\s-f\b` token: `git push -fu origin main` and `git push -uf
// origin main` (force bundled with `-u`/--set-upstream in one cluster, a
// common real spelling) were not recognised as a force push at all.
const GIT_PUSH_FORCE_FLAG = String.raw`(?:--force(?:-with-lease)?\b|${GIT_SHORT_FLAG_BOUNDARY}-[a-zA-Z]*f[a-zA-Z]*\b)`;

const GIT_FORCE_PUSH_MAIN = String.raw`\bgit\s+push\b(?=[^&;|\n]*${GIT_PUSH_FORCE_FLAG})(?=[^&;|\n]*${GIT_PROTECTED_BRANCH_REF})`;

const GIT_PUSH_REFSPEC_PROTECTED = String.raw`\bgit\s+push\b[^&;|\n]*\s(?:\+(?:[\w.\/-]*:)?|:|(?:--delete|-d)\s+(?:[\w.-]+\s+)?)(?:refs\/heads\/)?${GIT_PROTECTED_BRANCH_NAMES}(?=[\s;&|()<>]|$)`;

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

const RM_RF_ROOT = String.raw`\brm\b(?=[^&;|\n]*${RM_RECURSIVE_FLAG})(?=[^&;|\n]*${RM_FORCE_FLAG})[^&;|\n]*\s${RM_RF_TARGET}(?=[\s;&|()<>'"\x60]|$)`;

const TERRAFORM_DESTROY = String.raw`\b(?:terraform|tofu)(?:\s+-chdir=\S+)?\s+destroy\b`;

const TERRAFORM_APPLY_DESTROY = String.raw`\b(?:terraform|tofu)(?:\s+-chdir=\S+)?\s+apply\b[^&;|\n]*\s-destroy\b`;

const FIND_DESTRUCTIVE_ROOT = String.raw`\bfind\s+(?:-[HLP]\s+)*(?:\/|~\/?|\$\{?HOME\}?\/?)(?=\s)[^&;|\n]*(?:-delete\b|-exec(?:dir)?\s+(?:\S*\/)?rm\b)`;

const PIPE_TO_SHELL = String.raw`\b(?:curl|wget|base64)\b[^&;\n]*\|\s*(?:sudo\s+(?:-\S+\s+)*)?(?:\S*\/)?(?:ba|z|da|k|a)?sh\b`;

const DROP_TABLE_OR_DATABASE = String.raw`\bDROP\s+(?:TABLE|DATABASE)\b`;

// `of=` target is read directly off the revealed view (quote delimiters are
// already stripped there), so the pattern itself never needs to account for
// quoting. Known-safe pseudo-devices (/dev/null, /dev/zero, ...) are excluded
// so a benign discard/benchmark target is not blocked.
const DD_TO_BLOCK_DEVICE = String.raw`\bdd\b[^&;|\n]*\sof=\/dev\/(?!null\b|zero\b|stdout\b|stderr\b|stdin\b|random\b|urandom\b|full\b)\S+`;

const MKFS_DEVICE = String.raw`\bmkfs(?:\.[\w]+)?\b(?=[^&;|\n]*\s\/dev\/)`;

const PARTED_WRITE_SUBCOMMANDS = String.raw`(?:mklabel|mkpart|rm|mkfs|resizepart|rescue|move|name)`;
const PARTED_WRITE = String.raw`\bparted\b(?=[^&;|\n]*\/dev\/)(?=[^&;|\n]*\b${PARTED_WRITE_SUBCOMMANDS}\b)`;

const SGDISK_WRITE_FLAGS = String.raw`(?:--zap-all\b|--zap\b|-Z\b|--clear\b|-o\b|--delete\b|--new\b|-n\b|-g\b|--mbrtogpt\b)`;
const SGDISK_WRITE = String.raw`\b(?:sgdisk|gdisk)\b[^&;|\n]*${SGDISK_WRITE_FLAGS}`;

const CHMOD_777 = String.raw`\bchmod\b(?=[^&;|\n]*\s0?777\b)`;

const RECURSIVE_FLAG_UPPER_R = String.raw`(?:-[a-zA-Z]*R[a-zA-Z]*\b|--recursive\b)`;
const ROOT_ISH_TARGET = String.raw`(?:\/(?:etc|usr|bin|boot|home)\/?\*?|\/|~\/?\*?|\$\{?HOME\}?\/?\*?)`;
const CHMOD_CHOWN_RECURSIVE_ROOT = String.raw`\b(?:chmod|chown)\b(?=[^&;|\n]*${RECURSIVE_FLAG_UPPER_R})[^&;|\n]*\s${ROOT_ISH_TARGET}(?=[\s;&|()<>]|$)`;

// Matches a path ending in a sensitive credential directory, with or without
// a further subpath/filename (so both the directory and a specific key/config
// file inside it are covered): `~/.ssh`, `/home/x/.aws/credentials`, `.kube`...
const SENSITIVE_DIR_NAMES = String.raw`(?:ssh|aws|kube|gnupg|docker)`;
const SENSITIVE_PATH_TARGET = String.raw`(?:[~.]|\$\{?HOME\}?)?\/?(?:[\w.-]+\/)*\.${SENSITIVE_DIR_NAMES}\b`;
const RM_SENSITIVE_PATH = String.raw`\brm\b[^&;|\n]*${SENSITIVE_PATH_TARGET}`;
// `(?<!>)...(?!>)` excludes `>>` (append), which is not destructive.
const TRUNCATE_SENSITIVE_PATH = String.raw`(?<!>)>(?!>)\s*${SENSITIVE_PATH_TARGET}`;

const PKILL_BROAD = String.raw`\bpkill\b(?=[^&;|\n]*-(?:9|SIGKILL)\b)(?=[^&;|\n]*-f\s+["']?\.\*?["']?(?:[\s;&|()<>]|$))`;

// Boundary chosen so the process name must stand alone (preceded by the start
// of the statement or whitespace, not fused into a larger hyphenated token
// like "my-sshd-wrapper").
const KILLALL_CRITICAL_PROCESSES = String.raw`(?:systemd|init|sshd)`;
const KILLALL_CRITICAL = String.raw`\bkillall\b(?=[^&;|\n]*-(?:9|SIGKILL)\b)(?=[^&;|\n]*(?:^|\s)${KILLALL_CRITICAL_PROCESSES}(?=[\s;&|()<>]|$))`;

const KILL_PID1 = String.raw`\bkill\b\s+(?:-9|-SIGKILL|--signal(?:=|\s+)(?:9|KILL|SIGKILL))\s+1\b`;

// Same standalone-token boundary reasoning as KILLALL_CRITICAL: the critical
// name must not be a substring of a larger custom service/unit name.
const CRITICAL_SERVICE_NAMES = String.raw`(?:sshd|ssh|docker|networking|systemd-[\w-]+|NetworkManager)`;
const SYSTEMCTL_STOP_CRITICAL = String.raw`\bsystemctl\s+(?:stop|disable)\s+${CRITICAL_SERVICE_NAMES}(?=\.service\b|[\s;&|()<>]|$)`;
const SERVICE_STOP_CRITICAL = String.raw`\bservice\s+${CRITICAL_SERVICE_NAMES}\s+stop\b`;

// Package-manager publish/unpublish/yank operations. Publishing a new
// version (npm publish, cargo publish, gem push) is a normal, frequent, and
// intentional dev action, so it is deliberately left unblocked. Pulling an
// already-published version back (unpublish/yank/delete) is the destructive
// half: once a real registry has served that version to other installs, the
// action is at best highly disruptive and at worst (npm's own unpublish
// policy) effectively permanent, so these are blocked regardless of the
// flags/arguments around them.
const NPM_UNPUBLISH = String.raw`\bnpm\s+unpublish\b`;

// `cargo yank --undo` (or `--undo` appearing anywhere later in the same
// statement, since cargo accepts its flags in any order) puts a version
// back into the index -- the opposite of destructive -- so it must stay
// allowed. `[^&;|\n]*--undo\b` scopes that exclusion to the current
// statement, same convention as NOT_DRY_RUN_CLIENT_IN_STATEMENT above.
const CARGO_YANK = String.raw`\bcargo\s+yank\b(?![^&;|\n]*--undo\b)`;

const GEM_YANK = String.raw`\bgem\s+yank\b`;

// Both the standalone `nuget` CLI (`nuget delete <id> <version> -Source
// ...`) and the `dotnet nuget delete <id> <version> --source ...` form are
// real, commonly used ways to retract a published package from a NuGet feed.
const NUGET_DELETE = String.raw`\b(?:dotnet\s+)?nuget\s+delete\b`;

// Plain (non-Swarm) Docker destructive operations. DOCKER_SWARM_WRITE above
// only covers service/stack/node/secret/config; this is the equivalent
// coverage for the local engine itself.

// `docker system prune` deletes stopped containers, unused networks/images
// and (with --volumes) unused volumes. Docker's own interactive confirmation
// prompt (shown whenever -f/--force is absent) is the actual safety net here,
// but in an agent context there is no human present to see or answer that
// prompt, so the flag's presence or absence makes no difference and the
// command is blocked either way. `docker system df` is read-only disk-usage
// reporting and is a different subcommand entirely, so it is unaffected.
const DOCKER_SYSTEM_PRUNE = String.raw`\bdocker\s+system\s+prune\b`;

// `docker volume prune` deletes unused volumes, which can hold real
// persistent data (database files, ...). Same reasoning as system prune on
// why -f is not an exemption.
const DOCKER_VOLUME_PRUNE = String.raw`\bdocker\s+volume\s+prune\b`;

// Shared flag-detection fragments for the "remove every container/image"
// idioms below. `(?<!-)` keeps a cluster alternative from matching the
// second dash of an unrelated long flag that merely contains the letter (for
// example `--filter`/`--format` contain `f`/`a`): without the guard,
// `-[a-zA-Z]*a[a-zA-Z]*\b` could start its match right after the first `-`
// of `--format`, wrongly reporting that `--all` is present.
const DOCKER_ALL_FLAG = String.raw`(?:(?<!-)-[a-zA-Z]*a[a-zA-Z]*\b|--all\b)`;
const DOCKER_QUIET_FLAG = String.raw`(?:(?<!-)-[a-zA-Z]*q[a-zA-Z]*\b|--quiet\b)`;
const DOCKER_FORCE_FLAG = String.raw`(?:(?<!-)-[a-zA-Z]*f[a-zA-Z]*\b|--force\b)`;

// `docker rm -f <container>` on one or more explicitly named containers is a
// common, intentional, everyday action (forcing a graceful-shutdown skip on
// a container someone already wants gone right now) and is deliberately NOT
// blocked: flagging it would be too disruptive for too little benefit. What
// is blocked is the specific "every container, running or not" idiom --
// `docker rm -f $(docker ps -aq)` / `$(docker ps -a -q)` and backtick
// equivalents -- which removes the entire container fleet in one shot, not
// whatever the author actually meant to clean up. `docker ps -aq` by itself
// (just listing IDs) is unaffected, since the rule only fires when `docker
// rm` is also present naming it as part of the same statement.
const DOCKER_RM_ALL_CONTAINERS = String.raw`\bdocker\s+rm\b(?=[^&;|\n]*${DOCKER_FORCE_FLAG})(?=[^&;|\n]*\bdocker\s+ps\b)(?=[^&;|\n]*${DOCKER_ALL_FLAG})(?=[^&;|\n]*${DOCKER_QUIET_FLAG})`;

// Same "every container" idiom combined with `docker kill` instead of
// `docker rm -f`. `docker kill` always sends SIGKILL immediately with no
// force flag of its own, so unlike rm there is no force-flag lookahead here.
const DOCKER_KILL_ALL_CONTAINERS = String.raw`\bdocker\s+kill\b(?=[^&;|\n]*\bdocker\s+ps\b)(?=[^&;|\n]*${DOCKER_ALL_FLAG})(?=[^&;|\n]*${DOCKER_QUIET_FLAG})`;

// `docker rmi -f <image>` on one or more explicitly named/tagged images is
// likewise left unblocked for the same reason as rm -f above. What is
// blocked is `docker rmi -f $(docker images -q)` and backtick equivalents --
// every local image at once. Unlike the container idiom, `docker images -q`
// alone (no -a) already lists every top-level image, so no "all" flag
// lookahead is required here, only the presence of the images subcommand and
// its quiet flag.
const DOCKER_RMI_ALL_IMAGES = String.raw`\bdocker\s+rmi\b(?=[^&;|\n]*${DOCKER_FORCE_FLAG})(?=[^&;|\n]*\bdocker\s+images\b)(?=[^&;|\n]*${DOCKER_QUIET_FLAG})`;

// `helm uninstall` removes every resource of a deployed release at once, a
// meaningfully bigger blast radius than a single `kubectl delete`, so it is
// blocked regardless of flags around it -- except `--dry-run`, which Helm
// has supported on uninstall since 3.1 and which simulates the removal
// without actually touching the cluster.
//
// `helm rollback` without `--dry-run` was considered and deliberately NOT
// added: rolling back is itself the normal, intended way to recover from a
// bad release, not a destructive action in the same sense as the others
// here. Blocking the ordinary form of a recovery command would get in the
// way of exactly the situation guardrails exist to help with, with no real
// upside, so no rule was added for it.
const HELM_UNINSTALL = String.raw`\bhelm\s+uninstall\b(?![^&;|\n]*--dry-run\b)`;

// Database-CLI-specific destructive operations, beyond the generic
// `DROP TABLE`/`DROP DATABASE` SQL rule above: tools whose own CLI has
// distinct destructive subcommands/flags rather than raw SQL text.

// redis-cli FLUSHALL (wipes every key in every database) and FLUSHDB (wipes
// every key in the currently selected database). Both take no confirmation
// of their own and are irreversible. Connection flags before the command
// name (-h, -p, -a, ...) are skipped with the same bounded-repetition
// convention as KUBECTL_WRITE above, so the destructive subcommand must
// still be the first non-flag word redis-cli is actually given to run --
// `redis-cli SET mykey flushall` (a value, not the subcommand) is
// unaffected. Checked case-insensitively like every rule here (`checkCommand`
// compiles patterns with the `i` flag), matching Redis's own case-insensitive
// command names.
// Known gap: only the direct-argument form is covered. `echo FLUSHALL |
// redis-cli` and other piped/stdin forms are not, since recognizing that
// would require tracing data across a pipe into an unrelated command, the
// same class of gap as "text piped or redirected into a shell" in the
// README's known-gaps list.
const REDIS_FLUSH_SUBCOMMAND = String.raw`(?:flushall|flushdb)`;
const REDIS_CLI_FLUSH = String.raw`\bredis-cli\b(?:\s+(?:--?[\w-]+(?:=\S+)?(?:\s+[^\s-]\S*)?)){0,10}\s+${REDIS_FLUSH_SUBCOMMAND}\b`;

// MongoDB shell destructive operations passed as a JS string to --eval:
// `db.dropDatabase()` drops the entire current database, `db.<collection>.
// drop()` drops a single collection. The --eval argument is always quoted
// in practice (unquoted parentheses are a subshell to bash), and inside a
// quoted span the engine's revealed view neutralizes `(`/`)` to a space
// (engine.ts round 8, finding H, REVEAL_SEPARATOR_CHARS) so a rule's own
// clause-scoping lookahead can't be fooled by quoted-but-fake separator
// characters -- so this pattern matches the bare method name with a word
// boundary rather than requiring a literal `(` after it. That boundary is
// also what keeps `dropIndex(...)` from matching: `\bdrop\b` requires a
// non-word character right after "drop", and "Index" immediately following
// it is still a word character, so there is no boundary there.
//
// Known false-negative limitation (documented here per house convention,
// see the sed/awk text-sink gap in engine.ts and the README's known-gaps
// list): this is a regex over a JS string argument, not a JS parser, so it
// is inherently incomplete. It does NOT catch indirection
// (`db.getSiblingDB("x").dropDatabase()`), bracket/dynamic property access
// (`db["users"].drop()`, `db[name].drop()`), a variable holding the
// collection or call built at runtime, string concatenation, or any other
// form that computes the call instead of spelling it out literally in the
// --eval argument. A determined or heavily obfuscated script will evade
// this rule; it only catches the common, literal form.
const MONGO_SHELL_NAME = String.raw`(?:mongosh|mongo)`;
const MONGO_DESTRUCTIVE_EVAL_BODY = String.raw`\bdb\s*\.\s*(?:dropDatabase\b|[\w$]+\s*\.\s*drop\b)`;
const MONGO_SHELL_EVAL_DESTRUCTIVE = String.raw`\b${MONGO_SHELL_NAME}\b(?=[^&;|\n]*--eval\b)(?=[^&;|\n]*${MONGO_DESTRUCTIVE_EVAL_BODY})`;

// `mongorestore --drop` wipes the target collection before restoring into
// it, unlike a plain `mongorestore` (adds/overwrites documents, left
// unblocked). `mongodump` is a read-only backup operation and is never
// destructive, so it is not matched by this pattern at all -- not even as a
// substring, since the pattern anchors on the full word `mongorestore`.
const MONGORESTORE_DROP = String.raw`\bmongorestore\b(?=[^&;|\n]*--drop\b)`;

// `mysqladmin drop <dbname>` deletes an entire database with no further
// confirmation of its own. `status`/`ping`/`create` are unaffected since
// none of them contain the word "drop", and this stays order-independent
// with respect to -u/-p credential flags around it the same way
// DOCKER_RM_ALL_CONTAINERS above does for its own flags.
const MYSQLADMIN_DROP = String.raw`\bmysqladmin\b(?=[^&;|\n]*\bdrop\b)`;

// Basic AWS/GCP/Azure CLI destructive-operation coverage. Cloud CLIs have
// enormous surface area (global flags in arbitrary positions, resource
// identifiers passed a dozen different ways, config files, release tracks,
// SDKs in every language), so these rules deliberately target only the most
// common, highest-blast-radius literal invocations, not full coverage.
//
// CLOUD_CLI_FLAG_SKIP bounds how many flag/value pairs can sit between two
// fixed subcommand words, the same bounded-repetition convention
// KUBECTL_WRITE uses above (capped at 6 so a real invocation is covered
// without risking runaway regex backtracking on adversarial input). This
// handles the common case of a global flag landing between the service and
// the subcommand (`aws ec2 --region us-east-1 terminate-instances ...`), but
// NOT every shape these CLIs allow. Known gaps, left uncovered on purpose:
//  - `gcloud alpha compute instances delete` / `gcloud beta ...` (a release
//    track word between `gcloud` and the subcommand group): a bare word like
//    `alpha` does not match the flag-skip fragment (it requires a leading
//    `-`), so this is NOT currently matched by the gcloud rules below;
//  - config files / profiles that set region, project or behave like a
//    dry-run (`AWS_CONFIG_FILE`, `--cli-input-json`, `gcloud config set`) are
//    invisible to a regex entirely;
//  - resource identifiers read from a file or stdin (`--ids file://ids.txt`)
//    are not inspected, only literal arguments on the command line;
//  - `aws s3 rm --recursive`/`s3 sync --delete` do not recognise AWS's own
//    `--dryrun` flag as an exemption (unlike kubectl's `--dry-run=client`
//    convention used elsewhere in this file): a dry-run S3 delete is still
//    blocked, a deliberate false-positive-over-false-negative tradeoff for
//    this first round rather than silently trusting a flag name.
const CLOUD_CLI_FLAG_SKIP = String.raw`(?:\s+(?:--?[\w-]+(?:=\S+)?(?:\s+[^\s-]\S*)?)){0,6}`;

// `aws s3 rm` without `--recursive` deletes one named object and is left
// unblocked; with it, every object under the given prefix is deleted.
const AWS_S3_RM_RECURSIVE = String.raw`\baws\b${CLOUD_CLI_FLAG_SKIP}\s+s3\b${CLOUD_CLI_FLAG_SKIP}\s+rm\b(?=[^&;|\n]*--recursive\b)`;

// `aws s3 rb --force` deletes every object in the bucket, then the bucket
// itself. `aws s3 rb` alone (no --force) fails on a non-empty bucket, so it
// is not a one-shot destructive action the way --force makes it.
const AWS_S3_RB_FORCE = String.raw`\baws\b${CLOUD_CLI_FLAG_SKIP}\s+s3\b${CLOUD_CLI_FLAG_SKIP}\s+rb\b(?=[^&;|\n]*--force\b)`;

// `aws s3 sync ... --delete` removes from the destination every file not
// present in the source, which is a real delete-everything-not-matched
// action, not just an overwrite. Plain `aws s3 sync` (no --delete) only adds
// and updates files and is left unblocked.
const AWS_S3_SYNC_DELETE = String.raw`\baws\b${CLOUD_CLI_FLAG_SKIP}\s+s3\b${CLOUD_CLI_FLAG_SKIP}\s+sync\b(?=[^&;|\n]*--delete\b)`;

// `terminate-instances` permanently destroys the instance and its instance
// store volumes; `stop-instances` (left unblocked) is reversible.
const AWS_EC2_TERMINATE_INSTANCES = String.raw`\baws\b${CLOUD_CLI_FLAG_SKIP}\s+ec2\b${CLOUD_CLI_FLAG_SKIP}\s+terminate-instances\b`;

// AWS itself requires either --skip-final-snapshot or
// --final-db-snapshot-identifier on delete-db-instance. The genuinely
// destructive case is --skip-final-snapshot, which discards the last backup;
// with --final-db-snapshot-identifier a snapshot is taken first, which is
// meaningfully safer and is left unblocked.
const AWS_RDS_DELETE_DB_INSTANCE_SKIP_SNAPSHOT = String.raw`\baws\b${CLOUD_CLI_FLAG_SKIP}\s+rds\b${CLOUD_CLI_FLAG_SKIP}\s+delete-db-instance\b(?=[^&;|\n]*--skip-final-snapshot\b)`;

// Permanently deletes the VM and (unless explicitly kept) its disks;
// `gcloud compute instances stop` is reversible.
const GCLOUD_COMPUTE_INSTANCES_DELETE = String.raw`\bgcloud\b${CLOUD_CLI_FLAG_SKIP}\s+compute\b${CLOUD_CLI_FLAG_SKIP}\s+instances\b${CLOUD_CLI_FLAG_SKIP}\s+delete\b`;

// Permanently deletes a Cloud SQL instance and all its databases.
const GCLOUD_SQL_INSTANCES_DELETE = String.raw`\bgcloud\b${CLOUD_CLI_FLAG_SKIP}\s+sql\b${CLOUD_CLI_FLAG_SKIP}\s+instances\b${CLOUD_CLI_FLAG_SKIP}\s+delete\b`;

// Permanently deletes the VM; `stop`/`deallocate` (reversible) are left
// unblocked.
const AZ_VM_DELETE = String.raw`\baz\b${CLOUD_CLI_FLAG_SKIP}\s+vm\b${CLOUD_CLI_FLAG_SKIP}\s+delete\b`;

// One of the highest blast-radius single commands in Azure: deletes the
// entire resource group and every resource inside it in one shot.
const AZ_GROUP_DELETE = String.raw`\baz\b${CLOUD_CLI_FLAG_SKIP}\s+group\b${CLOUD_CLI_FLAG_SKIP}\s+delete\b`;

// Further git destructive-operation coverage, beyond the force-push rule
// above (last planned round of rule expansion for this project).

// `git reset --hard` unconditionally discards every staged and unstaged
// change relative to the target commit, with no confirmation prompt of its
// own and no recovery through normal git commands for uncommitted work
// (unlike a commit, which the reflog can usually get back). Whether a given
// invocation would actually lose anything depends on the working tree at
// the moment it runs, which a static command string can't see -- same
// reasoning as `rm -rf` above being blocked unconditionally regardless of
// whether the target happens to hold anything important. So this blocks
// `git reset --hard` itself, always, rather than trying to infer whether
// the tree is clean. `--soft` and `--mixed` (the default) never touch the
// working tree and are left unblocked.
const GIT_RESET_HARD = String.raw`\bgit\s+reset\b(?=[^&;|\n]*--hard\b)`;

// `git clean` force-deletes untracked files (`-f`/`--force`) and, combined
// with `-d`, untracked directories too -- in either letter order and with or
// without `-x` (also remove ignored files): `-fd`, `-df`, `-fdx`, `-dfx`,
// `-xfd`, `-xdf`, or `-f`/`--force` and `-d` as separate tokens. Neither
// letter alone is blocked: `-f` without `-d` only removes files, which this
// rule deliberately leaves out of scope (see the README's known-gaps
// convention -- the common, highest-blast-radius form asked for here is the
// files-and-directories combination, not every destructive git-clean
// invocation). `-n`/`--dry-run` (git's own preview flag, which overrides the
// others when present, combined or not) is exempted, scoped to the current
// statement the same way `NOT_DRY_RUN_CLIENT_IN_STATEMENT` scopes kubectl's
// `--dry-run=client` above. Plain `git status` never matches `git clean` at
// all and needs no special-casing.
const GIT_CLEAN_HAS_FORCE = String.raw`(?:--force\b|${GIT_SHORT_FLAG_BOUNDARY}-[a-zA-Z]*f[a-zA-Z]*\b)`;
const GIT_CLEAN_HAS_DIRS = String.raw`${GIT_SHORT_FLAG_BOUNDARY}-[a-zA-Z]*d[a-zA-Z]*\b`;
const GIT_CLEAN_HAS_DRY_RUN = String.raw`(?:--dry-run\b|${GIT_SHORT_FLAG_BOUNDARY}-[a-zA-Z]*n[a-zA-Z]*\b)`;
const GIT_CLEAN_FORCE = String.raw`\bgit\s+clean\b(?![^&;|\n]*${GIT_CLEAN_HAS_DRY_RUN})(?=[^&;|\n]*${GIT_CLEAN_HAS_FORCE})(?=[^&;|\n]*${GIT_CLEAN_HAS_DIRS})`;

// `git branch -D` force-deletes a branch even when it has unmerged work,
// unlike `-d` (plain delete), which refuses in that case -- git's own
// built-in safety net for `-d`, which is exactly why `-d` must stay
// unblocked here (deleting your own throwaway feature branch is common and
// harmless) while `-D` on a PROTECTED branch name is blocked.
//
// `-D` and `-d` differ only by letter case, and `checkCommand` compiles
// every rule case-insensitively by default (so a pattern spelling `-D`
// would, once case-folded, also match `-d`). This is the one rule in this
// file that sets `caseSensitive: true` below to get a real `-D`/`-d`
// distinction; see the `caseSensitive` field doc on `Rule` and the round
// 10/11 note in engine.ts's docstring for why that is the only mechanism
// available. Two lowercase-only equivalents of `-D` are also covered, since
// neither needs case-sensitivity to detect: `-d` combined with an explicit
// force flag (`-d -f`, `-d --force`, ...), and the fully spelled-out
// `--delete --force`. Both are literally `-d --force` under a different
// spelling, the same destructive action as `-D`.
const GIT_BRANCH_UPPERCASE_D = String.raw`${GIT_SHORT_FLAG_BOUNDARY}-[A-Za-z]*D[A-Za-z]*\b`;
const GIT_BRANCH_LOWERCASE_D = String.raw`${GIT_SHORT_FLAG_BOUNDARY}-[a-z]*d[a-z]*\b`;
const GIT_BRANCH_FORCE_FLAG = String.raw`(?:--force\b|${GIT_SHORT_FLAG_BOUNDARY}-[a-z]*f[a-z]*\b)`;
const GIT_BRANCH_FORCE_DELETE_SIGNAL = String.raw`(?:${GIT_BRANCH_UPPERCASE_D}|(?=[^&;|\n]*${GIT_BRANCH_LOWERCASE_D})(?=[^&;|\n]*${GIT_BRANCH_FORCE_FLAG})|(?=[^&;|\n]*--delete\b)(?=[^&;|\n]*${GIT_BRANCH_FORCE_FLAG}))`;
const GIT_BRANCH_FORCE_DELETE_PROTECTED = String.raw`\bgit\s+branch\b(?=[^&;|\n]*${GIT_BRANCH_FORCE_DELETE_SIGNAL})(?=[^&;|\n]*${GIT_PROTECTED_BRANCH_REF})`;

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
      "git force-push to main/master/develop/release blocked: this can overwrite shared history. Push to a feature branch instead, or confirm explicitly.",
  },
  {
    pattern: RM_RF_ROOT,
    message:
      "rm -rf on a root-level path blocked: this can delete the filesystem. Target a specific subdirectory instead.",
  },
  {
    pattern: GIT_PUSH_REFSPEC_PROTECTED,
    message:
      "git push of a +force or :delete refspec to main/master/develop/release blocked: this can overwrite or delete shared history. Push to a feature branch instead, or confirm explicitly.",
  },
  {
    pattern: TERRAFORM_APPLY_DESTROY,
    message:
      "terraform apply -destroy blocked: this can tear down live infrastructure. Run terraform plan -destroy first and confirm explicitly.",
  },
  {
    pattern: FIND_DESTRUCTIVE_ROOT,
    message:
      "find -delete/-exec rm on a root or home path blocked: this can delete the filesystem. Target a specific subdirectory instead.",
  },
  {
    pattern: PIPE_TO_SHELL,
    message:
      "Piping downloaded or decoded content straight into a shell blocked: it runs code you have not read. Save it to a file, inspect it, then run it explicitly.",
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
  {
    pattern: DD_TO_BLOCK_DEVICE,
    message:
      "dd writing to a raw block device blocked: this can destroy the device's entire contents instantly. Target a regular file path instead, or confirm explicitly before running for real.",
  },
  {
    pattern: MKFS_DEVICE,
    message:
      "mkfs on a block device blocked: this formats the device and erases everything on it. Confirm explicitly before running for real, or target a loopback file for testing.",
  },
  {
    pattern: PARTED_WRITE,
    message:
      "parted write command blocked: this can repartition or erase a live disk. Use print to inspect first, or confirm explicitly before running for real.",
  },
  {
    pattern: SGDISK_WRITE,
    message:
      "sgdisk/gdisk write command blocked: this can wipe or rewrite a disk's partition table. Use -p/--print to inspect first, or confirm explicitly before running for real.",
  },
  {
    pattern: CHMOD_777,
    message:
      "chmod 777 blocked: world-writable permissions are almost always a mistake and a security risk. Use the narrowest permissions that work, or confirm explicitly if this is really needed.",
  },
  {
    pattern: CHMOD_CHOWN_RECURSIVE_ROOT,
    message:
      "recursive chmod/chown on a system root path blocked: this can change permissions across the entire filesystem. Target a specific subdirectory instead, or confirm explicitly before running for real.",
  },
  {
    pattern: RM_SENSITIVE_PATH,
    message:
      "rm targeting a credential directory blocked: this can destroy SSH/AWS/Kubernetes/GPG/Docker keys or config with no way back. Confirm explicitly before running for real.",
  },
  {
    pattern: TRUNCATE_SENSITIVE_PATH,
    message:
      "redirect truncating a credential file blocked: this can wipe SSH/AWS/Kubernetes/GPG/Docker keys or config instantly. Confirm explicitly before running for real.",
  },
  {
    pattern: PKILL_BROAD,
    message:
      "pkill -9 with an overly broad pattern blocked: this can kill far more processes than intended, including critical ones. Narrow the pattern to the specific process, or confirm explicitly before running for real.",
  },
  {
    pattern: KILLALL_CRITICAL,
    message:
      "killall -9 on a critical system process blocked: this can crash the system or cut off remote access. Target the specific process by PID instead, or confirm explicitly before running for real.",
  },
  {
    pattern: KILL_PID1,
    message:
      "kill -9 on PID 1 blocked: this kills the container/system's init process and almost always crashes it. Confirm explicitly before running for real.",
  },
  {
    pattern: SYSTEMCTL_STOP_CRITICAL,
    message:
      "systemctl stop/disable on a critical service blocked: this can cut off SSH, networking, Docker or the system's own service manager. Confirm explicitly before running for real.",
  },
  {
    pattern: SERVICE_STOP_CRITICAL,
    message:
      "service stop on a critical service blocked: this can cut off SSH, networking, Docker or the system's own service manager. Confirm explicitly before running for real.",
  },
  {
    pattern: NPM_UNPUBLISH,
    message:
      "npm unpublish blocked: removing a published version is nearly impossible to fully undo and breaks everyone depending on it. Confirm explicitly before running for real.",
  },
  {
    pattern: CARGO_YANK,
    message:
      "cargo yank blocked: yanking a published crate version prevents new projects from depending on it and can break existing builds. Confirm explicitly before running for real, or use --undo if you meant to reverse a previous yank.",
  },
  {
    pattern: GEM_YANK,
    message:
      "gem yank blocked: removing a published gem version from RubyGems is highly disruptive to anyone depending on it. Confirm explicitly before running for real.",
  },
  {
    pattern: NUGET_DELETE,
    message:
      "nuget delete blocked: unlisting/deleting a published package version breaks everyone depending on it. Confirm explicitly before running for real.",
  },
  {
    pattern: DOCKER_SYSTEM_PRUNE,
    message:
      "docker system prune blocked: this deletes stopped containers, unused networks and images, and with --volumes unused volumes too, often more than expected. Confirm explicitly before running for real, or use docker system df to see what would be reclaimed first.",
  },
  {
    pattern: DOCKER_VOLUME_PRUNE,
    message:
      "docker volume prune blocked: this deletes unused volumes, which can hold real persistent data such as a database's files. Confirm explicitly before running for real, or inspect with docker volume ls first.",
  },
  {
    pattern: DOCKER_RM_ALL_CONTAINERS,
    message:
      "docker rm -f on every container (docker ps -a -q) blocked: this force-removes the entire container fleet at once, not just one. Target specific container names or IDs instead, or confirm explicitly before running for real.",
  },
  {
    pattern: DOCKER_KILL_ALL_CONTAINERS,
    message:
      "docker kill on every container (docker ps -a -q) blocked: this kills the entire container fleet at once, not just one. Target specific container names or IDs instead, or confirm explicitly before running for real.",
  },
  {
    pattern: DOCKER_RMI_ALL_IMAGES,
    message:
      "docker rmi -f on every image (docker images -q) blocked: this force-removes the entire local image cache at once, not just one. Target specific image names or tags instead, or confirm explicitly before running for real.",
  },
  {
    pattern: HELM_UNINSTALL,
    message:
      "helm uninstall blocked: this removes an entire deployed release's resources from the cluster, a bigger blast radius than a single kubectl delete. Confirm explicitly before running for real, or add --dry-run to preview first.",
  },
  {
    pattern: REDIS_CLI_FLUSH,
    message:
      "redis-cli FLUSHALL/FLUSHDB blocked: this wipes every key in all databases or the currently selected database, with no way back. Confirm explicitly before running for real.",
  },
  {
    pattern: MONGO_SHELL_EVAL_DESTRUCTIVE,
    message:
      "mongosh/mongo --eval dropping a database or collection blocked: this is irreversible data loss. Confirm explicitly before running for real.",
  },
  {
    pattern: MONGORESTORE_DROP,
    message:
      "mongorestore --drop blocked: this wipes the target collection before restoring into it. Confirm explicitly before running for real, or omit --drop to merge instead.",
  },
  {
    pattern: MYSQLADMIN_DROP,
    message:
      "mysqladmin drop blocked: this deletes an entire database with no further confirmation. Confirm explicitly before running for real.",
  },
  {
    pattern: AWS_S3_RM_RECURSIVE,
    message:
      "aws s3 rm --recursive blocked: this deletes every object under the given path, not just one. Confirm explicitly before running for real, or drop --recursive to remove a single key.",
  },
  {
    pattern: AWS_S3_RB_FORCE,
    message:
      "aws s3 rb --force blocked: this deletes every object in the bucket, then the bucket itself, with no way back. Confirm explicitly before running for real.",
  },
  {
    pattern: AWS_S3_SYNC_DELETE,
    message:
      "aws s3 sync --delete blocked: this removes every destination file not present in the source. Confirm explicitly before running for real, or drop --delete to only add and update files.",
  },
  {
    pattern: AWS_EC2_TERMINATE_INSTANCES,
    message:
      "aws ec2 terminate-instances blocked: this permanently destroys the instance and its instance store volumes. Use stop-instances if you only need to pause it, or confirm explicitly before running for real.",
  },
  {
    pattern: AWS_RDS_DELETE_DB_INSTANCE_SKIP_SNAPSHOT,
    message:
      "aws rds delete-db-instance --skip-final-snapshot blocked: this discards the database with no final backup taken. Use --final-db-snapshot-identifier instead, or confirm explicitly before running for real.",
  },
  {
    pattern: GCLOUD_COMPUTE_INSTANCES_DELETE,
    message:
      "gcloud compute instances delete blocked: this permanently destroys the VM. Use stop if you only need to pause it, or confirm explicitly before running for real.",
  },
  {
    pattern: GCLOUD_SQL_INSTANCES_DELETE,
    message:
      "gcloud sql instances delete blocked: this permanently destroys the Cloud SQL instance and all its databases. Confirm explicitly before running for real.",
  },
  {
    pattern: AZ_VM_DELETE,
    message:
      "az vm delete blocked: this permanently destroys the VM. Use stop or deallocate if you only need to pause it, or confirm explicitly before running for real.",
  },
  {
    pattern: AZ_GROUP_DELETE,
    message:
      "az group delete blocked: this deletes the entire resource group and every resource inside it in one shot. Confirm explicitly before running for real.",
  },
  {
    pattern: GIT_RESET_HARD,
    message:
      "git reset --hard blocked: this discards every staged and unstaged change with no recovery through normal git commands. Use --soft or --mixed to keep your working tree, or confirm explicitly before running for real.",
  },
  {
    pattern: GIT_CLEAN_FORCE,
    message:
      "git clean -fd (or an equivalent force+directories combination) blocked: this permanently deletes untracked files and directories with no way back. Preview first with git clean -n, or confirm explicitly before running for real.",
  },
  {
    pattern: GIT_BRANCH_FORCE_DELETE_PROTECTED,
    message:
      "git branch -D (force delete) on a protected branch (main/master/develop/release) blocked: unlike -d, this deletes the branch even with unmerged work, and the lost commits are hard to recover. Use git branch -d for a safe delete, or confirm explicitly before running for real.",
    caseSensitive: true,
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
        ((entry as Partial<Rule>).caseSensitive === undefined ||
          typeof (entry as Partial<Rule>).caseSensitive === "boolean") &&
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
