import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkCommand } from "../../src/guardrails/engine.js";
import {
  DEFAULT_RULES,
  isWellFormedRules,
  loadRules,
  loadValidatedRules,
  type Rule,
} from "../../src/guardrails/rules.js";

describe("checkCommand with DEFAULT_RULES", () => {
  it("passes a read-only kubectl command", () => {
    expect(checkCommand(DEFAULT_RULES, "kubectl get pods")).toBeNull();
  });

  it("blocks kubectl apply", () => {
    expect(checkCommand(DEFAULT_RULES, "kubectl apply -f x.yaml")).not.toBeNull();
  });

  it("passes kubectl apply with --dry-run=client", () => {
    expect(
      checkCommand(DEFAULT_RULES, "kubectl apply -f x.yaml --dry-run=client"),
    ).toBeNull();
  });

  it("passes kubectl apply with --dry-run=client in a compound command", () => {
    expect(
      checkCommand(
        DEFAULT_RULES,
        "kubectl apply -f x.yaml --dry-run=client && echo ok",
      ),
    ).toBeNull();
  });

  it("blocks kubectl delete", () => {
    expect(checkCommand(DEFAULT_RULES, "kubectl delete pod foo")).not.toBeNull();
  });

  it("passes a read-only docker command", () => {
    expect(checkCommand(DEFAULT_RULES, "docker service ls")).toBeNull();
  });

  it("blocks docker service update", () => {
    expect(checkCommand(DEFAULT_RULES, "docker service update myservice")).not.toBeNull();
  });

  it("passes docker service update with --dry-run=client", () => {
    expect(
      checkCommand(DEFAULT_RULES, "docker service update myservice --dry-run=client"),
    ).toBeNull();
  });

  it("passes docker service update with --dry-run=client in a compound command", () => {
    expect(
      checkCommand(
        DEFAULT_RULES,
        "docker service update myservice --dry-run=client && echo ok",
      ),
    ).toBeNull();
  });

  it("blocks git force push to main", () => {
    expect(checkCommand(DEFAULT_RULES, "git push --force origin main")).not.toBeNull();
  });

  it("blocks git force push with -f to master", () => {
    expect(checkCommand(DEFAULT_RULES, "git push -f origin master")).not.toBeNull();
  });

  it("passes git push to main without force", () => {
    expect(checkCommand(DEFAULT_RULES, "git push origin main")).toBeNull();
  });

  it("passes git force push to a feature branch", () => {
    expect(
      checkCommand(DEFAULT_RULES, "git push --force origin feature-branch"),
    ).toBeNull();
  });

  it("still blocks git force push to master when --dry-run=client appears in another clause", () => {
    expect(
      checkCommand(
        DEFAULT_RULES,
        "git push --force origin master; echo --dry-run=client",
      ),
    ).not.toBeNull();
  });

  it("blocks rm -rf on root", () => {
    expect(checkCommand(DEFAULT_RULES, "rm -rf /")).not.toBeNull();
  });

  it("blocks rm -rf on an unquoted root-ish path", () => {
    expect(checkCommand(DEFAULT_RULES, "rm -rf /etc")).not.toBeNull();
  });

  it("passes rm -rf on a relative subdirectory", () => {
    expect(checkCommand(DEFAULT_RULES, "rm -rf ./build")).toBeNull();
  });

  it("still blocks rm -rf on root when --dry-run=client appears in another clause", () => {
    expect(
      checkCommand(DEFAULT_RULES, "rm -rf / ; echo --dry-run=client"),
    ).not.toBeNull();
  });

  it("blocks terraform destroy", () => {
    expect(checkCommand(DEFAULT_RULES, "terraform destroy")).not.toBeNull();
  });

  it("passes terraform plan", () => {
    expect(checkCommand(DEFAULT_RULES, "terraform plan -destroy")).toBeNull();
  });

  it("still blocks terraform destroy when --dry-run=client appears in another clause", () => {
    expect(
      checkCommand(DEFAULT_RULES, "terraform destroy; : --dry-run=client"),
    ).not.toBeNull();
  });

  it("blocks DROP TABLE", () => {
    expect(checkCommand(DEFAULT_RULES, "DROP TABLE users;")).not.toBeNull();
  });

  it("blocks DROP DATABASE", () => {
    expect(checkCommand(DEFAULT_RULES, "drop database recallsafe;")).not.toBeNull();
  });

  it("still blocks DROP TABLE when --dry-run=client appears in another clause", () => {
    expect(
      checkCommand(DEFAULT_RULES, "DROP TABLE users; --dry-run=client"),
    ).not.toBeNull();
  });

  it("passes a non-destructive ALTER TABLE", () => {
    expect(
      checkCommand(DEFAULT_RULES, "ALTER TABLE users ADD COLUMN foo INT"),
    ).toBeNull();
  });

  it("passes a benign command containing 'delete' as a string literal", () => {
    expect(checkCommand(DEFAULT_RULES, 'echo "please delete nothing"')).toBeNull();
  });

  it("returns null when no rules match", () => {
    expect(checkCommand(DEFAULT_RULES, "ls -la")).toBeNull();
  });

  describe("rm -rf coverage gaps (I4)", () => {
    it("blocks rm -rf /*", () => {
      expect(checkCommand(DEFAULT_RULES, "rm -rf /*")).not.toBeNull();
    });

    it("blocks rm -rf ~", () => {
      expect(checkCommand(DEFAULT_RULES, "rm -rf ~")).not.toBeNull();
    });

    it("blocks rm -rf $HOME", () => {
      expect(checkCommand(DEFAULT_RULES, "rm -rf $HOME")).not.toBeNull();
    });

    it("blocks rm -rf ~/", () => {
      expect(checkCommand(DEFAULT_RULES, "rm -rf ~/")).not.toBeNull();
    });

    it("blocks rm -r -f / (separated flags)", () => {
      expect(checkCommand(DEFAULT_RULES, "rm -r -f /")).not.toBeNull();
    });
  });

  describe("false positives on quoted string arguments (I4)", () => {
    it("passes git commit -m with 'terraform destroy' inside the quoted message", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'git commit -m "terraform destroy docs"'),
      ).toBeNull();
    });

    it("passes git commit -m with 'kubectl apply' inside the quoted message", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          'git commit -m "fix: avoid kubectl apply in CI"',
        ),
      ).toBeNull();
    });

    it("passes grep -r for the literal string 'drop table'", () => {
      expect(checkCommand(DEFAULT_RULES, 'grep -r "drop table" .')).toBeNull();
    });

    it("passes echo of the literal string 'kubectl delete'", () => {
      expect(checkCommand(DEFAULT_RULES, 'echo "kubectl delete"')).toBeNull();
    });
  });

  describe("quoted-string masking regression (Critical re-review fix)", () => {
    it("blocks rm -rf / after a quoted git commit message", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'git commit -m "wip" && rm -rf /'),
      ).not.toBeNull();
    });

    it("blocks kubectl apply after a quoted echo", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          'echo "setup done" && kubectl apply -f x.yaml',
        ),
      ).not.toBeNull();
    });

    it("blocks rm -rf / after an empty quoted echo", () => {
      expect(checkCommand(DEFAULT_RULES, 'echo "" && rm -rf /')).not.toBeNull();
    });

    it("blocks DROP TABLE after an empty quoted echo", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'echo "" ; DROP TABLE users;'),
      ).not.toBeNull();
    });

    it("blocks git force push to main after an empty quoted echo", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          'echo "" && git push --force origin main',
        ),
      ).not.toBeNull();
    });

    it("blocks terraform destroy after an empty quoted echo", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'echo "" && terraform destroy'),
      ).not.toBeNull();
    });

    it("blocks an unquoted destructive command even when an earlier quoted span contains destructive-looking text (multi-span masking)", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          'echo "rm -rf /" && kubectl apply -f x.yaml',
        ),
      ).not.toBeNull();
    });
  });

  describe("cross-quote-type masking regression (Critical re-review fix, round 2)", () => {
    it("blocks rm -rf / even when a stray double-quote inside a single-quoted span pairs with a later unrelated double-quoted span", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          `git commit -m 'Width: 12" wide' && rm -rf / && kubectl get pods -o "json"`,
        ),
      ).not.toBeNull();
    });

    it("blocks rm -rf / in the minimal stray-double-quote-inside-single-quotes repro", () => {
      expect(
        checkCommand(DEFAULT_RULES, `echo 'x"' && rm -rf / && echo "y"`),
      ).not.toBeNull();
    });

    it("blocks rm -rf / even when a stray single-quote inside a double-quoted span is followed by a later unrelated single-quoted span (mirror direction)", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          `echo "it's fine" && rm -rf / && echo 'z'`,
        ),
      ).not.toBeNull();
    });

    it("masks the remainder of the command after an unterminated quote, same as any properly closed span, and this still blocks because the destructive text is upstream of the quote", () => {
      // The trailing `'` here never closes. The masked tail now STAYS
      // masked (it is no longer reverted back to unmasked/visible text --
      // see maskQuotedSpans's docstring). That's still safe here: `rm -rf
      // /` appears BEFORE the unterminated quote opens, so masking the
      // tail never touches it -- it's still checked by RM_RF_ROOT. Masking
      // the tail only ever hides characters from the quote's opening
      // delimiter onward; it can't retroactively hide text that already
      // appeared earlier in the command.
      expect(
        checkCommand(DEFAULT_RULES, `echo foo && rm -rf / && echo '`),
      ).not.toBeNull();
    });

    it("blocks kubectl delete when --dry-run=client only appears inside an unterminated single-quoted span", () => {
      // Confirmed exploit this fix closes: reverting the unterminated tail
      // used to expose `--dry-run=client` as quoted content that was never
      // a real flag, making NOT_DRY_RUN_CLIENT_IN_STATEMENT wrongly think a
      // dry run was requested and suppressing KUBECTL_WRITE entirely.
      // Masking (not reverting) the tail keeps that text hidden, so the
      // exclusion correctly stays "not found" and the rule still fires.
      expect(
        checkCommand(
          DEFAULT_RULES,
          "kubectl delete pod foo -l 'x=--dry-run=client",
        ),
      ).not.toBeNull();
    });

    it("blocks docker service update when --dry-run=client only appears inside an unterminated single-quoted span", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          "docker service update foo -l 'x=--dry-run=client",
        ),
      ).not.toBeNull();
    });
  });

  describe("backslash-escaped quote characters (round 4)", () => {
    it("blocks rm -rf / after an escaped double quote outside any span", () => {
      expect(checkCommand(DEFAULT_RULES, 'echo \\" && rm -rf /')).not.toBeNull();
    });

    it("blocks terraform destroy after an escaped double quote outside any span", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'echo \\" && terraform destroy'),
      ).not.toBeNull();
    });

    it("blocks DROP TABLE after an escaped double quote outside any span", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'echo \\" && DROP TABLE users'),
      ).not.toBeNull();
    });

    it("blocks rm -rf / after an escaped single quote outside any span", () => {
      expect(checkCommand(DEFAULT_RULES, "echo \\' && rm -rf /")).not.toBeNull();
    });

    it("treats a backslash inside a single-quoted span as literal, so the span still closes at the next quote", () => {
      expect(
        checkCommand(DEFAULT_RULES, "echo 'a\\' && rm -rf /"),
      ).not.toBeNull();
    });

    it("does not let an escaped double quote close a double-quoted span early", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'echo "say \\" && terraform destroy \\" now"'),
      ).toBeNull();
    });

    it("still blocks a real unquoted command after a properly closed quoted span containing destructive-looking text", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'echo "fake rm -rf /" && kubectl apply -f x.yaml'),
      ).not.toBeNull();
    });

    it("lets an escaped backslash pair be consumed so the following quote still opens a span", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'echo \\\\"rm -rf /"'),
      ).toBeNull();
    });

    it("does not crash on a trailing lone backslash", () => {
      expect(checkCommand(DEFAULT_RULES, "rm -rf / \\")).not.toBeNull();
      expect(checkCommand(DEFAULT_RULES, 'echo "x\\')).toBeNull();
    });
  });

  describe("ANSI-C $'...' quoting (round 5, finding A)", () => {
    it("blocks rm -rf / after $'\\'' (escaped quote inside ANSI-C span)", () => {
      expect(checkCommand(DEFAULT_RULES, "echo $'\\'' && rm -rf /")).not.toBeNull();
    });

    it("blocks rm -rf / after $'a\\'b'", () => {
      expect(checkCommand(DEFAULT_RULES, "echo $'a\\'b' && rm -rf /")).not.toBeNull();
    });

    it("blocks terraform destroy after $'\\''", () => {
      expect(
        checkCommand(DEFAULT_RULES, "echo $'\\'' ; terraform destroy -auto-approve"),
      ).not.toBeNull();
    });

    it("keeps destructive-looking text inside a $'...' span masked", () => {
      expect(checkCommand(DEFAULT_RULES, "echo $'rm -rf /'")).toBeNull();
    });

    it("treats $' inside double quotes as literal text, not an ANSI-C opener", () => {
      expect(
        checkCommand(DEFAULT_RULES, `echo "$'" && rm -rf /`),
      ).not.toBeNull();
    });
  });

  describe("comments (round 5, finding B)", () => {
    it("blocks rm -rf / on the line after a comment containing a stray quote", () => {
      expect(checkCommand(DEFAULT_RULES, "echo hi # don't\nrm -rf /")).not.toBeNull();
    });

    it("blocks a force push on the line after a comment containing a stray quote", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          `git commit -m "wip" # it's done\ngit push --force origin main`,
        ),
      ).not.toBeNull();
    });

    it("treats # right after an operator as a comment, like bash", () => {
      expect(checkCommand(DEFAULT_RULES, "echo hi;# don't\nrm -rf /")).not.toBeNull();
      expect(checkCommand(DEFAULT_RULES, "echo hi|# don't\nrm -rf /")).not.toBeNull();
    });

    it("does not treat # inside a word as a comment", () => {
      expect(checkCommand(DEFAULT_RULES, "echo a#b && rm -rf /")).not.toBeNull();
    });

    it("does not treat # after an escaped space as a comment", () => {
      expect(checkCommand(DEFAULT_RULES, "echo \\ #x; rm -rf /")).not.toBeNull();
    });

    it("does not block destructive-looking text that only appears in a comment", () => {
      expect(checkCommand(DEFAULT_RULES, "echo hi # rm -rf /")).toBeNull();
    });

    it("blocks a real command on the next line after a comment with destructive-looking text", () => {
      expect(
        checkCommand(DEFAULT_RULES, "echo hi # rm -rf / it's fine\nterraform destroy"),
      ).not.toBeNull();
    });
  });

  describe("heredocs (round 5, finding B)", () => {
    it("blocks rm -rf / after a heredoc whose body has a stray quote", () => {
      expect(
        checkCommand(DEFAULT_RULES, "cat <<EOF\ndon't\nEOF\nrm -rf /"),
      ).not.toBeNull();
    });

    it("does not block destructive-looking text that only appears in a heredoc body", () => {
      expect(checkCommand(DEFAULT_RULES, "cat <<EOF\nrm -rf /\nEOF")).toBeNull();
    });

    it("blocks a real command after a heredoc with destructive-looking text and a stray quote", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          "cat <<'EOF'\nrm -rf / isn't run\nEOF\nkubectl apply -f x.yaml",
        ),
      ).not.toBeNull();
    });

    it("still checks the rest of the line the heredoc operator is on", () => {
      expect(
        checkCommand(DEFAULT_RULES, "cat <<EOF && rm -rf /\nbody\nEOF"),
      ).not.toBeNull();
    });

    it("handles <<- with tab-indented terminator", () => {
      expect(
        checkCommand(DEFAULT_RULES, "cat <<-EOF\n\tdon't\n\tEOF\nrm -rf /"),
      ).not.toBeNull();
    });

    it("handles two heredocs on one line", () => {
      expect(
        checkCommand(DEFAULT_RULES, "cat <<A <<B\nit's\nA\ndon't\nB\nrm -rf /"),
      ).not.toBeNull();
    });

    it("does not treat a <<< here-string as a heredoc", () => {
      expect(
        checkCommand(DEFAULT_RULES, "cat <<< x\nrm -rf /"),
      ).not.toBeNull();
    });

    it("does not treat an arithmetic shift as a heredoc", () => {
      expect(checkCommand(DEFAULT_RULES, "echo $((1<<2))\nrm -rf /")).not.toBeNull();
      expect(checkCommand(DEFAULT_RULES, "((x=1<<2))\nrm -rf /")).not.toBeNull();
    });

    it("checks command substitution inside an unquoted-delimiter heredoc body, which bash executes", () => {
      expect(
        checkCommand(DEFAULT_RULES, "cat <<EOF\n$(rm -rf /)\nEOF"),
      ).not.toBeNull();
    });

    it("does not check command substitution inside a quoted-delimiter heredoc body, which bash leaves literal", () => {
      expect(
        checkCommand(DEFAULT_RULES, "cat <<'EOF'\n$(rm -rf /)\nEOF"),
      ).toBeNull();
    });

    it("blocks a heredoc followed by a real destructive command and a comment followed by another", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          "cat <<EOF\nrm -rf / don't\nEOF\necho ok # it's\ngit push -f origin master",
        ),
      ).not.toBeNull();
    });
  });

  describe("nested execution: command substitution, bash -c, eval (round 5, finding C)", () => {
    it('blocks echo "$(rm -rf /)"', () => {
      expect(checkCommand(DEFAULT_RULES, 'echo "$(rm -rf /)"')).not.toBeNull();
    });

    it("blocks echo \"`rm -rf /`\"", () => {
      expect(checkCommand(DEFAULT_RULES, 'echo "`rm -rf /`"')).not.toBeNull();
    });

    it('blocks bash -c "rm -rf /"', () => {
      expect(checkCommand(DEFAULT_RULES, 'bash -c "rm -rf /"')).not.toBeNull();
    });

    it("blocks sh -c 'rm -rf /'", () => {
      expect(checkCommand(DEFAULT_RULES, "sh -c 'rm -rf /'")).not.toBeNull();
    });

    it('blocks eval "rm -rf /"', () => {
      expect(checkCommand(DEFAULT_RULES, 'eval "rm -rf /"')).not.toBeNull();
    });

    it("blocks nested command substitution $(echo $(rm -rf /))", () => {
      expect(checkCommand(DEFAULT_RULES, "echo $(echo $(rm -rf /))")).not.toBeNull();
    });

    it("blocks bash -lc and /bin/bash -c variants", () => {
      expect(checkCommand(DEFAULT_RULES, "bash -lc 'terraform destroy'")).not.toBeNull();
      expect(checkCommand(DEFAULT_RULES, "/bin/bash -c 'terraform destroy'")).not.toBeNull();
      expect(checkCommand(DEFAULT_RULES, "sudo sh -o errexit -c 'rm -rf /'")).not.toBeNull();
    });

    it("blocks bash -c nested inside command substitution", () => {
      expect(
        checkCommand(DEFAULT_RULES, `echo "$(bash -c 'rm -rf /')"`),
      ).not.toBeNull();
    });

    it("propagates the inner rule's message", () => {
      expect(checkCommand(DEFAULT_RULES, 'eval "terraform destroy"')).toBe(
        checkCommand(DEFAULT_RULES, "terraform destroy"),
      );
    });

    it("passes safe command substitution", () => {
      expect(checkCommand(DEFAULT_RULES, 'echo "$(date)"')).toBeNull();
      expect(checkCommand(DEFAULT_RULES, 'echo "$(whoami)"')).toBeNull();
      expect(checkCommand(DEFAULT_RULES, "echo `date`")).toBeNull();
    });

    it("passes bash -c with a safe inner command", () => {
      expect(checkCommand(DEFAULT_RULES, 'bash -c "ls -la"')).toBeNull();
    });

    it("does not treat $(...) inside single quotes as executed", () => {
      expect(checkCommand(DEFAULT_RULES, "echo '$(rm -rf /)'")).toBeNull();
    });

    it("does not treat bash -c inside a quoted string as executed", () => {
      expect(
        checkCommand(DEFAULT_RULES, `git commit -m "docs: never run bash -c 'rm -rf /'"`),
      ).toBeNull();
    });

    it("stays bounded on pathologically deep nesting", () => {
      const deep = "$(".repeat(200) + "ls" + ")".repeat(200);
      expect(checkCommand(DEFAULT_RULES, `echo ${deep}`)).toBeNull();
    });
  });

  describe("rm -rf target boundary (round 6, A1)", () => {
    it.each([
      "rm -rf /;",
      "rm -rf /&&ls",
      "rm -rf /|cat",
      "(cd x && rm -rf /)",
      "(rm -rf /)",
      "rm -rf />/dev/null",
    ])("blocks %s", (command) => {
      expect(checkCommand(DEFAULT_RULES, command)).not.toBeNull();
    });

    it.each(["rm -rf /tmp/x;", "rm -rf ./x;", "rm -rf build/;", "rm -rf /tmp/a/b|cat"])(
      "passes %s",
      (command) => {
        expect(checkCommand(DEFAULT_RULES, command)).toBeNull();
      },
    );
  });

  describe("newline ends a statement for clause scoping (round 6, A2)", () => {
    it("blocks kubectl delete when --dry-run=client is only on a later line", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          "kubectl delete ns prod\nkubectl apply -f x.yaml --dry-run=client",
        ),
      ).not.toBeNull();
    });

    it("blocks docker service rm when --dry-run=client is only on a later line", () => {
      expect(
        checkCommand(DEFAULT_RULES, "docker service rm web\necho --dry-run=client"),
      ).not.toBeNull();
    });

    it("still passes a dry run on its own line", () => {
      expect(
        checkCommand(DEFAULT_RULES, "kubectl get pods\nkubectl apply -f x.yaml --dry-run=client"),
      ).toBeNull();
    });
  });

  describe("bounded work on nested execution chains (round 6, B)", () => {
    it("resolves a long eval chain quickly and blocks it", () => {
      const command = "eval ".repeat(24) + "x ; eval 'terraform destroy'";
      const start = performance.now();
      const result = checkCommand(DEFAULT_RULES, command);
      expect(performance.now() - start).toBeLessThan(1000);
      expect(result).not.toBeNull();
    });

    it("fails closed when the work budget is exhausted", () => {
      const command = "eval ".repeat(5000) + "ls";
      const start = performance.now();
      const result = checkCommand(DEFAULT_RULES, command);
      expect(performance.now() - start).toBeLessThan(2000);
      expect(result).not.toBeNull();
    });

    it("still allows legitimate 3-level nesting", () => {
      expect(
        checkCommand(DEFAULT_RULES, `bash -c "echo \\"$(eval 'echo $(date)')\\""`),
      ).toBeNull();
      expect(
        checkCommand(DEFAULT_RULES, `bash -c "echo \\"$(eval 'echo $(rm -rf /)')\\""`),
      ).not.toBeNull();
    });
  });

  describe("quoted operands stay visible to their own rule (round 6, C)", () => {
    it.each([
      'rm -rf "$HOME"',
      'rm -rf "/"',
      "rm -rf '~'",
      'git push --force origin "main"',
      "git push -f origin 'master'",
      'echo "x" ; rm -rf "/"',
      'kubectl delete pod foo -l "app=--dry-run=client"',
    ])("blocks %s", (command) => {
      expect(checkCommand(DEFAULT_RULES, command)).not.toBeNull();
    });

    it.each([
      'git commit -m "terraform destroy docs"',
      'git commit -m "fix: avoid kubectl apply in CI"',
      'git commit -am "drop table cleanup"',
      'git commit -m"rm -rf / is bad"',
      `git commit -m "$(cat <<'EOF'\nterraform destroy docs\nEOF\n)"`,
      'gh pr create --title "kubectl delete fix" --body "explains rm -rf /"',
      'grep -r "drop table" .',
      'echo "kubectl delete"',
      "printf '%s\\n' 'terraform destroy'",
      'kubectl logs x | grep "kubectl delete"',
      "sed -i 's/DROP TABLE/DROP TABLE IF EXISTS/' m.sql",
      "awk '/kubectl delete/ {print}' audit.log",
      'rm -rf "/tmp/x"',
      'kubectl apply -f "x.yaml" --dry-run=client',
    ])("passes %s", (command) => {
      expect(checkCommand(DEFAULT_RULES, command)).toBeNull();
    });
  });

  describe("SQL clients and remote execution (round 6, D)", () => {
    it.each([
      'psql -c "DROP TABLE users"',
      'mysql -e "DROP DATABASE prod"',
      'ssh host "kubectl delete ns prod"',
      "ssh host 'rm -rf /'",
      'su -c "rm -rf /"',
      'su - deploy -c "terraform destroy"',
      "psql -h db -U app --command='DROP TABLE users'",
      `ssh -p 22 -o StrictHostKeyChecking=no host 'bash -c "rm -rf /"'`,
      `su -c 'sh -c "rm -rf /"'`,
    ])("blocks %s", (command) => {
      expect(checkCommand(DEFAULT_RULES, command)).not.toBeNull();
    });

    it.each(['psql -c "SELECT * FROM users"', 'ssh host "ls -la"', "ssh host", "su - deploy"])(
      "passes %s",
      (command) => {
        expect(checkCommand(DEFAULT_RULES, command)).toBeNull();
      },
    );
  });

  describe("text-sink anchoring requires real command position (round 8, fix 1)", () => {
    it.each([
      'rm -rf grep "$HOME"',
      'rm -rf echo "/"',
      "rm -rf -- echo '~'",
      'rm -rf ./echo "/"',
      'rm -rf node_modules/.bin/rg "$HOME"',
      'git push --force origin echo "main"',
      "git push -f origin printf 'master'",
      'sqlite3 echo "DROP TABLE users"',
    ])("blocks %s (sink name is just a bare argument, not invoked)", (command) => {
      expect(checkCommand(DEFAULT_RULES, command)).not.toBeNull();
    });

    it.each([
      'echo "kubectl delete"',
      'grep -r "drop table" .',
      'printf "terraform destroy\\n"',
    ])("still passes %s (sink genuinely at the start of the command)", (command) => {
      expect(checkCommand(DEFAULT_RULES, command)).toBeNull();
    });

    it("still passes a sink genuinely in command position after a real separator", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'cd /tmp && echo "rm -rf /"'),
      ).toBeNull();
    });
  });

  describe("test-runner name-filter flags are recognised text sinks (round 8, optional)", () => {
    it.each([
      'npm run test -- -t "blocks rm -rf /"',
      'npx vitest run -t "kubectl delete"',
      'pytest -k "drop table"',
    ])("passes %s", (command) => {
      expect(checkCommand(DEFAULT_RULES, command)).toBeNull();
    });
  });

  describe("quoted separator characters do not end a clause in the revealed view (round 8, fix 2)", () => {
    it.each([
      'rm -rf ";" "$HOME"',
      "rm -rf ';' \"$HOME\"",
      'rm -rf "x|y" "$HOME"',
      "rm -rf \"a&b\" '/'",
      'rm -rf "\n" "$HOME"',
      'rm -r -f "a;b" "$HOME"',
      'git push --force origin "a;b" "main"',
    ])("blocks %s (the quoted junk argument is not the real separator it looks like)", (command) => {
      expect(checkCommand(DEFAULT_RULES, command)).not.toBeNull();
    });

    it("still blocks rm -rf \"$HOME\" with no embedded separator characters", () => {
      expect(checkCommand(DEFAULT_RULES, 'rm -rf "$HOME"')).not.toBeNull();
    });
  });

  describe("rm -rf target widening (round 8, fix 3)", () => {
    it.each([
      "rm -rf ${HOME}",
      "rm -rf $HOME/",
      "rm -rf $HOME/*",
      "rm -rf ~/*",
      "rm -rf ~/.*",
      "rm -rf /usr/",
    ])("blocks %s", (command) => {
      expect(checkCommand(DEFAULT_RULES, command)).not.toBeNull();
    });

    it.each(["rm -rf /tmp/x;", "rm -rf ./x;", "rm -rf build/;", "rm -rf /tmp/a/b|cat"])(
      "still passes %s (no new false positive)",
      (command) => {
        expect(checkCommand(DEFAULT_RULES, command)).toBeNull();
      },
    );
  });

  it("returns the matching rule's message, not just a boolean", () => {
    const rules = [{ pattern: "danger", message: "custom blocked message" }];
    expect(checkCommand(rules, "run danger now")).toBe("custom blocked message");
  });

  it("returns the first matching rule's message when several match", () => {
    const rules = [
      { pattern: "foo", message: "first" },
      { pattern: "foo", message: "second" },
    ];
    expect(checkCommand(rules, "foo")).toBe("first");
  });

  describe("dd to a block device", () => {
    it("blocks dd writing to /dev/sdX", () => {
      expect(
        checkCommand(DEFAULT_RULES, "dd if=/dev/zero of=/dev/sda bs=4M"),
      ).not.toBeNull();
    });

    it("blocks dd writing to /dev/nvmeXnY", () => {
      expect(
        checkCommand(DEFAULT_RULES, "dd if=image.iso of=/dev/nvme0n1"),
      ).not.toBeNull();
    });

    it("blocks dd writing to a quoted block device path", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          'dd if=/dev/zero of="/dev/nvme0n1" bs=1M',
        ),
      ).not.toBeNull();
    });

    it("passes dd writing to a regular file path (disk imaging to a file)", () => {
      expect(
        checkCommand(DEFAULT_RULES, "dd if=/dev/sda of=/tmp/image.img bs=4M"),
      ).toBeNull();
    });

    it("passes dd writing to a regular file path (ISO creation)", () => {
      expect(
        checkCommand(DEFAULT_RULES, "dd if=input.iso of=/tmp/test.img"),
      ).toBeNull();
    });

    it("passes dd writing to /dev/null", () => {
      expect(
        checkCommand(DEFAULT_RULES, "dd if=/dev/zero of=/dev/null count=10"),
      ).toBeNull();
    });
  });

  describe("mkfs on a block device", () => {
    it("blocks mkfs.ext4 on /dev/sdX1", () => {
      expect(
        checkCommand(DEFAULT_RULES, "mkfs.ext4 /dev/sdb1"),
      ).not.toBeNull();
    });

    it("blocks mkfs -t ext4 on /dev/sdX1", () => {
      expect(
        checkCommand(DEFAULT_RULES, "mkfs -t ext4 /dev/sdb1"),
      ).not.toBeNull();
    });

    it("passes mkfs.ext4 on a loopback file", () => {
      expect(checkCommand(DEFAULT_RULES, "mkfs.ext4 ./disk.img")).toBeNull();
    });

    it("passes mkfs.ext4 on a bare relative file", () => {
      expect(checkCommand(DEFAULT_RULES, "mkfs.ext4 disk.img")).toBeNull();
    });
  });

  describe("fdisk/parted/sgdisk/gdisk write operations", () => {
    it("blocks parted mklabel on a device", () => {
      expect(
        checkCommand(DEFAULT_RULES, "parted /dev/sda mklabel gpt"),
      ).not.toBeNull();
    });

    it("blocks parted rm on a device", () => {
      expect(
        checkCommand(DEFAULT_RULES, "parted /dev/sda rm 1"),
      ).not.toBeNull();
    });

    it("blocks sgdisk --zap-all on a device", () => {
      expect(
        checkCommand(DEFAULT_RULES, "sgdisk --zap-all /dev/sda"),
      ).not.toBeNull();
    });

    it("passes fdisk -l (inspection)", () => {
      expect(checkCommand(DEFAULT_RULES, "fdisk -l")).toBeNull();
    });

    it("passes parted print (inspection)", () => {
      expect(
        checkCommand(DEFAULT_RULES, "parted /dev/sda print"),
      ).toBeNull();
    });

    it("passes sgdisk -p (inspection)", () => {
      expect(checkCommand(DEFAULT_RULES, "sgdisk -p /dev/sda")).toBeNull();
    });
  });

  describe("chmod 777 and recursive chmod/chown on root paths", () => {
    it("blocks chmod 777", () => {
      expect(checkCommand(DEFAULT_RULES, "chmod 777 file.sh")).not.toBeNull();
    });

    it("blocks chmod -R 777", () => {
      expect(
        checkCommand(DEFAULT_RULES, "chmod -R 777 /var/www"),
      ).not.toBeNull();
    });

    it("blocks chown -R on /", () => {
      expect(checkCommand(DEFAULT_RULES, "chown -R user /")).not.toBeNull();
    });

    it("blocks chmod -R 000 on /etc", () => {
      expect(
        checkCommand(DEFAULT_RULES, "chmod -R 000 /etc"),
      ).not.toBeNull();
    });

    it("blocks a quoted chmod 777 mode", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'chmod "777" file.sh'),
      ).not.toBeNull();
    });

    it("passes chmod 700 on ~/.ssh (secure, non-recursive, not 777)", () => {
      expect(checkCommand(DEFAULT_RULES, "chmod 700 ~/.ssh")).toBeNull();
    });

    it("passes ordinary scoped chmod", () => {
      expect(checkCommand(DEFAULT_RULES, "chmod 644 file.txt")).toBeNull();
    });

    it("passes ordinary scoped chown", () => {
      expect(
        checkCommand(DEFAULT_RULES, "chown user:group ./build"),
      ).toBeNull();
    });

    it("passes recursive chown scoped to a project directory", () => {
      expect(
        checkCommand(DEFAULT_RULES, "chown -R user ./build"),
      ).toBeNull();
    });
  });

  describe("protecting .ssh/.aws/.kube/.gnupg/.docker credential paths", () => {
    it("blocks rm -rf ~/.ssh", () => {
      expect(checkCommand(DEFAULT_RULES, "rm -rf ~/.ssh")).not.toBeNull();
    });

    it("blocks rm ~/.aws/credentials", () => {
      expect(
        checkCommand(DEFAULT_RULES, "rm ~/.aws/credentials"),
      ).not.toBeNull();
    });

    it("blocks a quoted rm -rf ~/.ssh", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'rm -rf "~/.ssh"'),
      ).not.toBeNull();
    });

    it("blocks rm -rf on an absolute .aws path", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'rm -rf "/home/nestor/.aws"'),
      ).not.toBeNull();
    });

    it("blocks a truncating redirect into ~/.ssh/authorized_keys", () => {
      expect(
        checkCommand(DEFAULT_RULES, "> ~/.ssh/authorized_keys"),
      ).not.toBeNull();
    });

    it("blocks cat /dev/null redirected into ~/.kube/config", () => {
      expect(
        checkCommand(DEFAULT_RULES, "cat /dev/null > ~/.kube/config"),
      ).not.toBeNull();
    });

    it("passes reading ~/.ssh/config", () => {
      expect(checkCommand(DEFAULT_RULES, "cat ~/.ssh/config")).toBeNull();
    });

    it("passes editing ~/.ssh/config", () => {
      expect(checkCommand(DEFAULT_RULES, "vim ~/.ssh/config")).toBeNull();
    });

    it("passes ssh-keygen creating a new key", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          "ssh-keygen -t ed25519 -f ~/.ssh/id_ed25519",
        ),
      ).toBeNull();
    });

    it("passes appending (not truncating) into ~/.ssh/known_hosts", () => {
      expect(
        checkCommand(DEFAULT_RULES, "echo test >> ~/.ssh/known_hosts"),
      ).toBeNull();
    });
  });

  describe("kill -9/pkill/killall dangerous patterns", () => {
    it("blocks pkill -9 -f . (overly broad pattern)", () => {
      expect(checkCommand(DEFAULT_RULES, "pkill -9 -f .")).not.toBeNull();
    });

    it("blocks killall -9 sshd", () => {
      expect(checkCommand(DEFAULT_RULES, "killall -9 sshd")).not.toBeNull();
    });

    it("blocks kill -9 1 (PID 1)", () => {
      expect(checkCommand(DEFAULT_RULES, "kill -9 1")).not.toBeNull();
    });

    it("blocks a quoted kill -9 1", () => {
      expect(checkCommand(DEFAULT_RULES, 'kill -9 "1"')).not.toBeNull();
    });

    it("passes killing a scoped PID", () => {
      expect(checkCommand(DEFAULT_RULES, "kill -9 12345")).toBeNull();
    });

    it("passes pkill with a narrowly-named process", () => {
      expect(
        checkCommand(DEFAULT_RULES, "pkill -f my-dev-server"),
      ).toBeNull();
    });

    it("passes killall on an ordinary app process", () => {
      expect(checkCommand(DEFAULT_RULES, "killall -9 my-app")).toBeNull();
    });
  });

  describe("systemctl/service stop on critical services", () => {
    it("blocks systemctl stop sshd", () => {
      expect(
        checkCommand(DEFAULT_RULES, "systemctl stop sshd"),
      ).not.toBeNull();
    });

    it("blocks systemctl disable docker", () => {
      expect(
        checkCommand(DEFAULT_RULES, "systemctl disable docker"),
      ).not.toBeNull();
    });

    it("blocks service networking stop", () => {
      expect(
        checkCommand(DEFAULT_RULES, "service networking stop"),
      ).not.toBeNull();
    });

    it("passes systemctl stop on an arbitrary app service", () => {
      expect(
        checkCommand(DEFAULT_RULES, "systemctl stop my-app.service"),
      ).toBeNull();
    });

    it("passes systemctl stop on a hyphenated app service that merely contains 'sshd'", () => {
      expect(
        checkCommand(DEFAULT_RULES, "systemctl stop my-sshd-wrapper"),
      ).toBeNull();
    });

    it("passes systemctl stop on a service merely named 'sshd' with a .service suffix lookalike", () => {
      expect(
        checkCommand(DEFAULT_RULES, "systemctl stop my-sshd-wrapper.service"),
      ).toBeNull();
    });

    it("passes service stop on a hyphenated app service that merely contains 'sshd'", () => {
      expect(
        checkCommand(DEFAULT_RULES, "service my-sshd-wrapper stop"),
      ).toBeNull();
    });

    it("passes service stop on an arbitrary app service", () => {
      expect(
        checkCommand(DEFAULT_RULES, "service my-app stop"),
      ).toBeNull();
    });
  });

  describe("npm unpublish", () => {
    it("blocks npm unpublish with a bare package name", () => {
      expect(
        checkCommand(DEFAULT_RULES, "npm unpublish left-pad"),
      ).not.toBeNull();
    });

    it("blocks npm unpublish with a package@version spec", () => {
      expect(
        checkCommand(DEFAULT_RULES, "npm unpublish left-pad@1.0.0"),
      ).not.toBeNull();
    });

    it("blocks npm unpublish --force", () => {
      expect(
        checkCommand(DEFAULT_RULES, "npm unpublish --force"),
      ).not.toBeNull();
    });

    it("blocks npm unpublish with a scoped package and --force", () => {
      expect(
        checkCommand(DEFAULT_RULES, "npm unpublish @my-org/my-pkg@2.1.0 --force"),
      ).not.toBeNull();
    });

    it("passes plain npm publish", () => {
      expect(checkCommand(DEFAULT_RULES, "npm publish")).toBeNull();
    });

    it("passes npm publish --access public", () => {
      expect(
        checkCommand(DEFAULT_RULES, "npm publish --access public"),
      ).toBeNull();
    });

    it("passes npm install", () => {
      expect(checkCommand(DEFAULT_RULES, "npm install")).toBeNull();
    });

    it("passes npm version", () => {
      expect(checkCommand(DEFAULT_RULES, "npm version patch")).toBeNull();
    });

    it("passes npm deprecate (reversible, not blocked)", () => {
      expect(
        checkCommand(DEFAULT_RULES, "npm deprecate left-pad@1.0.0 \"use left-pad2 instead\""),
      ).toBeNull();
    });
  });

  describe("cargo yank", () => {
    it("blocks cargo yank with --vers", () => {
      expect(
        checkCommand(DEFAULT_RULES, "cargo yank --vers 1.0.1 my-crate"),
      ).not.toBeNull();
    });

    it("blocks cargo yank with a crate@version spec", () => {
      expect(
        checkCommand(DEFAULT_RULES, "cargo yank my-crate@1.0.1"),
      ).not.toBeNull();
    });

    it("blocks a quoted cargo yank crate@version spec", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'cargo yank "my-crate@1.0.1"'),
      ).not.toBeNull();
    });

    it("passes cargo yank --undo (un-yanking is not destructive)", () => {
      expect(
        checkCommand(DEFAULT_RULES, "cargo yank --undo --vers 1.0.1 my-crate"),
      ).toBeNull();
    });

    it("passes cargo yank --vers ... --undo with --undo trailing", () => {
      expect(
        checkCommand(DEFAULT_RULES, "cargo yank --vers 1.0.1 my-crate --undo"),
      ).toBeNull();
    });

    it("passes plain cargo publish", () => {
      expect(checkCommand(DEFAULT_RULES, "cargo publish")).toBeNull();
    });
  });

  describe("gem yank", () => {
    it("blocks gem yank with -v", () => {
      expect(
        checkCommand(DEFAULT_RULES, "gem yank my-gem -v 1.0.1"),
      ).not.toBeNull();
    });

    it("blocks gem yank with --version", () => {
      expect(
        checkCommand(DEFAULT_RULES, "gem yank my-gem --version 1.0.1"),
      ).not.toBeNull();
    });

    it("passes plain gem push", () => {
      expect(checkCommand(DEFAULT_RULES, "gem push my-gem-1.0.1.gem")).toBeNull();
    });

    it("passes gem build", () => {
      expect(checkCommand(DEFAULT_RULES, "gem build my-gem.gemspec")).toBeNull();
    });
  });

  describe("nuget delete", () => {
    it("blocks nuget delete with -Source", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          "nuget delete MyPackage 1.0.0 -Source https://api.nuget.org/v3/index.json",
        ),
      ).not.toBeNull();
    });

    it("blocks dotnet nuget delete with --source and --api-key", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          "dotnet nuget delete MyPackage 1.0.0 --source https://api.nuget.org/v3/index.json --api-key ABC123 --non-interactive",
        ),
      ).not.toBeNull();
    });

    it("passes nuget push (publishing a new package is normal)", () => {
      expect(
        checkCommand(DEFAULT_RULES, "nuget push MyPackage.1.0.0.nupkg -Source https://api.nuget.org/v3/index.json"),
      ).toBeNull();
    });

    it("passes dotnet nuget push", () => {
      expect(
        checkCommand(DEFAULT_RULES, "dotnet nuget push MyPackage.1.0.0.nupkg --source https://api.nuget.org/v3/index.json"),
      ).toBeNull();
    });
  });

  describe("docker system prune", () => {
    it("blocks docker system prune with no flags", () => {
      expect(checkCommand(DEFAULT_RULES, "docker system prune")).not.toBeNull();
    });

    it("blocks docker system prune -a --volumes -f", () => {
      expect(
        checkCommand(DEFAULT_RULES, "docker system prune -a --volumes -f"),
      ).not.toBeNull();
    });

    it("blocks docker system prune -af (combined short flags)", () => {
      expect(checkCommand(DEFAULT_RULES, "docker system prune -af")).not.toBeNull();
    });

    it("blocks docker system prune even without -f (no human to see the interactive prompt)", () => {
      expect(checkCommand(DEFAULT_RULES, "docker system prune --all")).not.toBeNull();
    });

    it("passes docker system df (read-only disk usage, not prune)", () => {
      expect(checkCommand(DEFAULT_RULES, "docker system df")).toBeNull();
    });
  });

  describe("docker volume prune", () => {
    it("blocks docker volume prune with no flags", () => {
      expect(checkCommand(DEFAULT_RULES, "docker volume prune")).not.toBeNull();
    });

    it("blocks docker volume prune -f", () => {
      expect(checkCommand(DEFAULT_RULES, "docker volume prune -f")).not.toBeNull();
    });

    it("blocks docker volume prune with a filter", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'docker volume prune --filter "label!=keep" -f'),
      ).not.toBeNull();
    });

    it("passes docker volume ls", () => {
      expect(checkCommand(DEFAULT_RULES, "docker volume ls")).toBeNull();
    });

    it("passes docker volume inspect", () => {
      expect(checkCommand(DEFAULT_RULES, "docker volume inspect my-data")).toBeNull();
    });
  });

  describe("docker rm -f / docker kill on every container", () => {
    it("blocks docker rm -f $(docker ps -aq)", () => {
      expect(
        checkCommand(DEFAULT_RULES, "docker rm -f $(docker ps -aq)"),
      ).not.toBeNull();
    });

    it("blocks docker rm -f $(docker ps -a -q) with separate flags", () => {
      expect(
        checkCommand(DEFAULT_RULES, "docker rm -f $(docker ps -a -q)"),
      ).not.toBeNull();
    });

    it("blocks docker rm --force with long-form --all --quiet flags", () => {
      expect(
        checkCommand(DEFAULT_RULES, "docker rm --force $(docker ps --all --quiet)"),
      ).not.toBeNull();
    });

    it("blocks docker rm -f on a backtick-substituted list of every container", () => {
      expect(
        checkCommand(DEFAULT_RULES, "docker rm -f `docker ps -aq`"),
      ).not.toBeNull();
    });

    it("blocks docker kill $(docker ps -aq) (same idiom, no force flag needed)", () => {
      expect(
        checkCommand(DEFAULT_RULES, "docker kill $(docker ps -aq)"),
      ).not.toBeNull();
    });

    it("blocks docker kill $(docker ps -a -q) with separate flags", () => {
      expect(
        checkCommand(DEFAULT_RULES, "docker kill $(docker ps -a -q)"),
      ).not.toBeNull();
    });

    it("passes docker rm -f on a single named container", () => {
      expect(checkCommand(DEFAULT_RULES, "docker rm -f my-container")).toBeNull();
    });

    it("passes docker rm -f on multiple explicitly named containers", () => {
      expect(
        checkCommand(DEFAULT_RULES, "docker rm -f web db cache"),
      ).toBeNull();
    });

    it("passes docker kill on a single named container", () => {
      expect(checkCommand(DEFAULT_RULES, "docker kill my-container")).toBeNull();
    });

    it("passes plain docker ps -aq (just listing, not combined with rm/kill)", () => {
      expect(checkCommand(DEFAULT_RULES, "docker ps -aq")).toBeNull();
    });

    it("passes docker ps --filter with --format (unrelated flags that happen to contain 'a')", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          'docker rm -f $(docker ps -q --filter "status=exited" --format "{{.Names}}")',
        ),
      ).toBeNull();
    });
  });

  describe("docker rmi -f on every image", () => {
    it("blocks docker rmi -f $(docker images -q)", () => {
      expect(
        checkCommand(DEFAULT_RULES, "docker rmi -f $(docker images -q)"),
      ).not.toBeNull();
    });

    it("blocks docker rmi --force with long-form --quiet", () => {
      expect(
        checkCommand(DEFAULT_RULES, "docker rmi --force $(docker images --quiet)"),
      ).not.toBeNull();
    });

    it("blocks docker rmi -f on a backtick-substituted list of every image", () => {
      expect(
        checkCommand(DEFAULT_RULES, "docker rmi -f `docker images -q`"),
      ).not.toBeNull();
    });

    it("passes docker rmi -f on a single named/tagged image", () => {
      expect(checkCommand(DEFAULT_RULES, "docker rmi -f myapp:1.0.0")).toBeNull();
    });

    it("passes plain docker images -q (just listing)", () => {
      expect(checkCommand(DEFAULT_RULES, "docker images -q")).toBeNull();
    });
  });

  describe("helm uninstall", () => {
    it("blocks helm uninstall with a bare release name", () => {
      expect(checkCommand(DEFAULT_RULES, "helm uninstall my-release")).not.toBeNull();
    });

    it("blocks helm uninstall with --namespace and --keep-history flags", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          "helm uninstall my-release --namespace prod --keep-history",
        ),
      ).not.toBeNull();
    });

    it("blocks a quoted helm uninstall release name", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'helm uninstall "my-release" -n prod'),
      ).not.toBeNull();
    });

    it("passes helm uninstall --dry-run (simulated, nothing actually removed)", () => {
      expect(
        checkCommand(DEFAULT_RULES, "helm uninstall my-release --dry-run"),
      ).toBeNull();
    });

    it("passes helm install", () => {
      expect(
        checkCommand(DEFAULT_RULES, "helm install my-release ./chart"),
      ).toBeNull();
    });

    it("passes helm upgrade", () => {
      expect(
        checkCommand(DEFAULT_RULES, "helm upgrade my-release ./chart"),
      ).toBeNull();
    });

    it("passes helm upgrade --install", () => {
      expect(
        checkCommand(DEFAULT_RULES, "helm upgrade --install my-release ./chart"),
      ).toBeNull();
    });

    it("passes helm list", () => {
      expect(checkCommand(DEFAULT_RULES, "helm list")).toBeNull();
    });
  });

  describe("redis-cli FLUSHALL / FLUSHDB", () => {
    it("blocks redis-cli FLUSHALL with no other arguments", () => {
      expect(checkCommand(DEFAULT_RULES, "redis-cli FLUSHALL")).not.toBeNull();
    });

    it("blocks redis-cli FLUSHDB with no other arguments", () => {
      expect(checkCommand(DEFAULT_RULES, "redis-cli FLUSHDB")).not.toBeNull();
    });

    it("blocks redis-cli flushall (lowercase, Redis commands are case-insensitive)", () => {
      expect(checkCommand(DEFAULT_RULES, "redis-cli flushall")).not.toBeNull();
    });

    it("blocks redis-cli FlushAll (mixed case)", () => {
      expect(checkCommand(DEFAULT_RULES, "redis-cli FlushAll")).not.toBeNull();
    });

    it("blocks redis-cli with connection flags before FLUSHALL", () => {
      expect(
        checkCommand(DEFAULT_RULES, "redis-cli -h prod-redis -p 6379 -a secret FLUSHALL"),
      ).not.toBeNull();
    });

    it("blocks redis-cli with connection flags before FLUSHDB", () => {
      expect(
        checkCommand(DEFAULT_RULES, "redis-cli -h localhost -n 1 FLUSHDB"),
      ).not.toBeNull();
    });

    it("passes plain redis-cli with no destructive subcommand", () => {
      expect(checkCommand(DEFAULT_RULES, "redis-cli")).toBeNull();
    });

    it("passes redis-cli GET key", () => {
      expect(checkCommand(DEFAULT_RULES, "redis-cli GET mykey")).toBeNull();
    });

    it("passes redis-cli KEYS *", () => {
      expect(checkCommand(DEFAULT_RULES, 'redis-cli KEYS "*"')).toBeNull();
    });

    it("passes redis-cli DBSIZE", () => {
      expect(checkCommand(DEFAULT_RULES, "redis-cli DBSIZE")).toBeNull();
    });

    it("passes redis-cli SET on a key literally named flushall (value, not the destructive subcommand)", () => {
      expect(checkCommand(DEFAULT_RULES, "redis-cli SET mykey flushall")).toBeNull();
    });
  });

  describe("mongosh/mongo --eval dropDatabase()/drop()", () => {
    it("blocks mongosh --eval db.dropDatabase()", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'mongosh --eval "db.dropDatabase()"'),
      ).not.toBeNull();
    });

    it("blocks mongo --eval db.dropDatabase()", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'mongo --eval "db.dropDatabase()"'),
      ).not.toBeNull();
    });

    it("blocks mongosh --eval db.<collection>.drop()", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'mongosh --eval "db.users.drop()"'),
      ).not.toBeNull();
    });

    it("blocks mongo --eval db.<collection>.drop() with a connection string first", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          'mongo "mongodb://localhost/mydb" --eval "db.orders.drop()"',
        ),
      ).not.toBeNull();
    });

    it("blocks mongosh --eval with extra whitespace inside the call", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'mongosh --eval "db .dropDatabase (  )"'),
      ).not.toBeNull();
    });

    it("passes mongosh --eval db.users.find()", () => {
      expect(
        checkCommand(DEFAULT_RULES, 'mongosh --eval "db.users.find()"'),
      ).toBeNull();
    });

    it("passes mongosh --eval db.stats()", () => {
      expect(checkCommand(DEFAULT_RULES, 'mongosh --eval "db.stats()"')).toBeNull();
    });

    it("passes mongo --eval db.users.dropIndex('x') (dropping an index, not the collection)", () => {
      expect(
        checkCommand(DEFAULT_RULES, "mongo --eval \"db.users.dropIndex('x')\""),
      ).toBeNull();
    });

    it("passes mongosh with no --eval at all", () => {
      expect(checkCommand(DEFAULT_RULES, "mongosh --quiet")).toBeNull();
    });
  });

  describe("mongorestore --drop", () => {
    it("blocks mongorestore --drop", () => {
      expect(checkCommand(DEFAULT_RULES, "mongorestore --drop /backup/mydb")).not.toBeNull();
    });

    it("blocks mongorestore with --drop among other flags", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          "mongorestore --nsInclude=mydb.* --drop --uri mongodb://localhost",
        ),
      ).not.toBeNull();
    });

    it("passes mongorestore without --drop", () => {
      expect(checkCommand(DEFAULT_RULES, "mongorestore /backup/mydb")).toBeNull();
    });

    it("passes mongodump entirely, even with flags that look similar", () => {
      expect(
        checkCommand(DEFAULT_RULES, "mongodump --db mydb --out /backup"),
      ).toBeNull();
    });
  });

  describe("mysqladmin drop", () => {
    it("blocks mysqladmin drop <dbname>", () => {
      expect(checkCommand(DEFAULT_RULES, "mysqladmin drop mydb")).not.toBeNull();
    });

    it("blocks mysqladmin drop with -u/-p credentials before it", () => {
      expect(
        checkCommand(DEFAULT_RULES, "mysqladmin -u root -psecret drop mydb"),
      ).not.toBeNull();
    });

    it("passes mysqladmin status", () => {
      expect(checkCommand(DEFAULT_RULES, "mysqladmin status")).toBeNull();
    });

    it("passes mysqladmin ping", () => {
      expect(checkCommand(DEFAULT_RULES, "mysqladmin ping")).toBeNull();
    });

    it("passes mysqladmin create <dbname>", () => {
      expect(checkCommand(DEFAULT_RULES, "mysqladmin create mydb")).toBeNull();
    });
  });

  describe("aws s3 rm --recursive / s3 rb --force / s3 sync --delete", () => {
    it("blocks aws s3 rm --recursive on a bucket prefix", () => {
      expect(
        checkCommand(DEFAULT_RULES, "aws s3 rm s3://my-bucket/path --recursive"),
      ).not.toBeNull();
    });

    it("blocks aws s3 rm --recursive with the flag before the target", () => {
      expect(
        checkCommand(DEFAULT_RULES, "aws s3 rm --recursive s3://my-bucket/"),
      ).not.toBeNull();
    });

    it("blocks aws s3 rm --recursive with a global flag between aws and s3", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          "aws --region us-east-1 s3 rm s3://my-bucket/path --recursive",
        ),
      ).not.toBeNull();
    });

    it("blocks aws s3 rb --force on a bucket", () => {
      expect(
        checkCommand(DEFAULT_RULES, "aws s3 rb s3://my-bucket --force"),
      ).not.toBeNull();
    });

    it("blocks aws s3 sync --delete", () => {
      expect(
        checkCommand(DEFAULT_RULES, "aws s3 sync . s3://my-bucket/path --delete"),
      ).not.toBeNull();
    });

    it("passes aws s3 rm on a single key (non-recursive)", () => {
      expect(
        checkCommand(DEFAULT_RULES, "aws s3 rm s3://my-bucket/path/file.txt"),
      ).toBeNull();
    });

    it("passes aws s3 ls", () => {
      expect(checkCommand(DEFAULT_RULES, "aws s3 ls s3://my-bucket")).toBeNull();
    });

    it("passes aws s3 cp", () => {
      expect(
        checkCommand(DEFAULT_RULES, "aws s3 cp file.txt s3://my-bucket/file.txt"),
      ).toBeNull();
    });

    it("passes aws s3 sync without --delete", () => {
      expect(
        checkCommand(DEFAULT_RULES, "aws s3 sync . s3://my-bucket/path"),
      ).toBeNull();
    });

    it("passes aws s3 rb without --force", () => {
      expect(checkCommand(DEFAULT_RULES, "aws s3 rb s3://my-bucket")).toBeNull();
    });
  });

  describe("aws ec2 terminate-instances", () => {
    it("blocks aws ec2 terminate-instances", () => {
      expect(
        checkCommand(DEFAULT_RULES, "aws ec2 terminate-instances --instance-ids i-0123456789"),
      ).not.toBeNull();
    });

    it("blocks aws ec2 terminate-instances with a global flag between ec2 and the subcommand", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          "aws ec2 --region us-east-1 terminate-instances --instance-ids i-0123456789",
        ),
      ).not.toBeNull();
    });

    it("passes aws ec2 stop-instances (reversible)", () => {
      expect(
        checkCommand(DEFAULT_RULES, "aws ec2 stop-instances --instance-ids i-0123456789"),
      ).toBeNull();
    });

    it("passes aws ec2 describe-instances", () => {
      expect(checkCommand(DEFAULT_RULES, "aws ec2 describe-instances")).toBeNull();
    });
  });

  describe("aws rds delete-db-instance --skip-final-snapshot", () => {
    it("blocks aws rds delete-db-instance with --skip-final-snapshot", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          "aws rds delete-db-instance --db-instance-identifier mydb --skip-final-snapshot",
        ),
      ).not.toBeNull();
    });

    it("blocks aws rds delete-db-instance with --skip-final-snapshot before the identifier", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          "aws rds delete-db-instance --skip-final-snapshot --db-instance-identifier mydb",
        ),
      ).not.toBeNull();
    });

    it("passes aws rds delete-db-instance with --final-db-snapshot-identifier (a snapshot is taken first)", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          "aws rds delete-db-instance --db-instance-identifier mydb --final-db-snapshot-identifier mydb-final",
        ),
      ).toBeNull();
    });

    it("passes aws rds describe-db-instances", () => {
      expect(checkCommand(DEFAULT_RULES, "aws rds describe-db-instances")).toBeNull();
    });
  });

  describe("gcloud compute instances delete", () => {
    it("blocks gcloud compute instances delete", () => {
      expect(
        checkCommand(DEFAULT_RULES, "gcloud compute instances delete my-instance"),
      ).not.toBeNull();
    });

    it("blocks gcloud compute instances delete with a global flag before compute", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          "gcloud --project my-project compute instances delete my-instance --zone=us-central1-a",
        ),
      ).not.toBeNull();
    });

    it("passes gcloud compute instances stop (reversible)", () => {
      expect(
        checkCommand(DEFAULT_RULES, "gcloud compute instances stop my-instance"),
      ).toBeNull();
    });

    it("passes gcloud compute instances list", () => {
      expect(checkCommand(DEFAULT_RULES, "gcloud compute instances list")).toBeNull();
    });
  });

  describe("gcloud sql instances delete", () => {
    it("blocks gcloud sql instances delete", () => {
      expect(
        checkCommand(DEFAULT_RULES, "gcloud sql instances delete my-instance"),
      ).not.toBeNull();
    });

    it("passes gcloud sql instances describe", () => {
      expect(
        checkCommand(DEFAULT_RULES, "gcloud sql instances describe my-instance"),
      ).toBeNull();
    });

    it("passes gcloud sql instances list", () => {
      expect(checkCommand(DEFAULT_RULES, "gcloud sql instances list")).toBeNull();
    });
  });

  describe("az vm delete", () => {
    it("blocks az vm delete", () => {
      expect(
        checkCommand(DEFAULT_RULES, "az vm delete --resource-group RG --name my-vm"),
      ).not.toBeNull();
    });

    it("blocks az vm delete --yes", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          "az vm delete --resource-group RG --name my-vm --yes",
        ),
      ).not.toBeNull();
    });

    it("passes az vm stop", () => {
      expect(
        checkCommand(DEFAULT_RULES, "az vm stop --resource-group RG --name my-vm"),
      ).toBeNull();
    });

    it("passes az vm deallocate", () => {
      expect(
        checkCommand(DEFAULT_RULES, "az vm deallocate --resource-group RG --name my-vm"),
      ).toBeNull();
    });

    it("passes az vm show", () => {
      expect(
        checkCommand(DEFAULT_RULES, "az vm show --resource-group RG --name my-vm"),
      ).toBeNull();
    });
  });

  describe("az group delete", () => {
    it("blocks az group delete", () => {
      expect(
        checkCommand(DEFAULT_RULES, "az group delete --name my-rg --yes"),
      ).not.toBeNull();
    });

    it("blocks az group delete with a global flag before group", () => {
      expect(
        checkCommand(
          DEFAULT_RULES,
          "az --subscription my-sub group delete --name my-rg --yes",
        ),
      ).not.toBeNull();
    });

    it("passes az group show", () => {
      expect(checkCommand(DEFAULT_RULES, "az group show --name my-rg")).toBeNull();
    });

    it("passes az group list", () => {
      expect(checkCommand(DEFAULT_RULES, "az group list")).toBeNull();
    });
  });

  describe("git reset --hard", () => {
    it("blocks git reset --hard with no target (discards the working tree against HEAD)", () => {
      expect(checkCommand(DEFAULT_RULES, "git reset --hard")).not.toBeNull();
    });

    it("blocks git reset --hard against a specific commit", () => {
      expect(checkCommand(DEFAULT_RULES, "git reset --hard HEAD~3")).not.toBeNull();
    });

    it("blocks git reset --hard against a remote ref", () => {
      expect(checkCommand(DEFAULT_RULES, "git reset --hard origin/main")).not.toBeNull();
    });

    it("passes git reset --soft", () => {
      expect(checkCommand(DEFAULT_RULES, "git reset --soft HEAD~1")).toBeNull();
    });

    it("passes git reset --mixed", () => {
      expect(checkCommand(DEFAULT_RULES, "git reset --mixed HEAD~1")).toBeNull();
    });

    it("passes a plain git reset with no flags", () => {
      expect(checkCommand(DEFAULT_RULES, "git reset HEAD file.txt")).toBeNull();
    });
  });

  describe("git clean -fd (force-delete untracked files and directories)", () => {
    it("blocks git clean -fd", () => {
      expect(checkCommand(DEFAULT_RULES, "git clean -fd")).not.toBeNull();
    });

    it("blocks git clean -df (reversed letter order)", () => {
      expect(checkCommand(DEFAULT_RULES, "git clean -df")).not.toBeNull();
    });

    it("blocks git clean -fdx / -dfx (also removing ignored files)", () => {
      expect(checkCommand(DEFAULT_RULES, "git clean -fdx")).not.toBeNull();
      expect(checkCommand(DEFAULT_RULES, "git clean -dfx")).not.toBeNull();
    });

    it("blocks git clean with -f and -d as separate flags", () => {
      expect(checkCommand(DEFAULT_RULES, "git clean -f -d")).not.toBeNull();
      expect(checkCommand(DEFAULT_RULES, "git clean --force -d")).not.toBeNull();
    });

    it("passes git clean -n (dry run preview)", () => {
      expect(checkCommand(DEFAULT_RULES, "git clean -n")).toBeNull();
    });

    it("passes git clean --dry-run", () => {
      expect(checkCommand(DEFAULT_RULES, "git clean --dry-run")).toBeNull();
    });

    it("passes git clean -fd when --dry-run is also present in the same statement", () => {
      expect(checkCommand(DEFAULT_RULES, "git clean --dry-run -fd")).toBeNull();
    });

    it("passes plain git status", () => {
      expect(checkCommand(DEFAULT_RULES, "git status")).toBeNull();
    });
  });

  describe("git branch -D on a protected branch", () => {
    it("blocks git branch -D main", () => {
      expect(checkCommand(DEFAULT_RULES, "git branch -D main")).not.toBeNull();
    });

    it("blocks git branch -D master", () => {
      expect(checkCommand(DEFAULT_RULES, "git branch -D master")).not.toBeNull();
    });

    it("blocks git branch -D develop", () => {
      expect(checkCommand(DEFAULT_RULES, "git branch -D develop")).not.toBeNull();
    });

    it("blocks git branch -D release/1.2", () => {
      expect(checkCommand(DEFAULT_RULES, "git branch -D release/1.2")).not.toBeNull();
    });

    it("blocks the lowercase -d plus -f equivalent of -D on a protected branch", () => {
      expect(checkCommand(DEFAULT_RULES, "git branch -d -f main")).not.toBeNull();
      expect(checkCommand(DEFAULT_RULES, "git branch --delete --force main")).not.toBeNull();
    });

    it("passes git branch -d main (safe delete, refuses on unmerged work)", () => {
      expect(checkCommand(DEFAULT_RULES, "git branch -d main")).toBeNull();
    });

    it("passes git branch -d on any branch name", () => {
      expect(checkCommand(DEFAULT_RULES, "git branch -d some-other-branch")).toBeNull();
    });

    it("passes git branch -D on a feature branch, including one containing a protected name as a substring", () => {
      expect(checkCommand(DEFAULT_RULES, "git branch -D my-feature-branch")).toBeNull();
      expect(checkCommand(DEFAULT_RULES, "git branch -D fix-main-typo")).toBeNull();
      expect(checkCommand(DEFAULT_RULES, "git branch -D feature/main-cleanup")).toBeNull();
    });
  });

  describe("git force-push flag-spelling gap (bundled short flags) and protected-name boundary", () => {
    it("blocks git push -fu / -uf origin main (force bundled with another short flag)", () => {
      expect(checkCommand(DEFAULT_RULES, "git push -fu origin main")).not.toBeNull();
      expect(checkCommand(DEFAULT_RULES, "git push -uf origin main")).not.toBeNull();
    });

    it("blocks git force push to develop and release/* (protected list extended for consistency with git branch -D)", () => {
      expect(checkCommand(DEFAULT_RULES, "git push --force origin develop")).not.toBeNull();
      expect(checkCommand(DEFAULT_RULES, "git push --force origin release/1.2")).not.toBeNull();
    });

    it("still blocks git push --force-with-lease to main", () => {
      expect(
        checkCommand(DEFAULT_RULES, "git push --force-with-lease origin main"),
      ).not.toBeNull();
    });

    it("passes git force push to a branch whose name merely contains a protected name as a substring", () => {
      expect(
        checkCommand(DEFAULT_RULES, "git push --force origin fix-main-typo"),
      ).toBeNull();
      expect(
        checkCommand(DEFAULT_RULES, "git push --force origin feature/main-cleanup"),
      ).toBeNull();
    });
  });
});

describe("round 8 post-review fixes", () => {
  it("blocks a quoted fake separator wrapped by a shell command that isn't recursively unwrapped", () => {
    expect(
      checkCommand(DEFAULT_RULES, 'script -c "cd infra;terraform destroy -auto-approve"'),
    ).not.toBeNull();
    expect(
      checkCommand(DEFAULT_RULES, 'tmux new-session "cd repo;git push --force origin main"'),
    ).not.toBeNull();
    expect(
      checkCommand(DEFAULT_RULES, 'watch "ctx;kubectl delete ns prod"'),
    ).not.toBeNull();
  });

  it("still passes a quoted separator next to a benign argument (regression check)", () => {
    expect(checkCommand(DEFAULT_RULES, 'rm -rf "$HOME"')).not.toBeNull();
    expect(checkCommand(DEFAULT_RULES, 'echo "a;b"')).toBeNull();
  });

  it("does not wrongly block an ordinary shell keyword wrapping a real text-sink", () => {
    expect(checkCommand(DEFAULT_RULES, 'if grep -q "DROP TABLE" schema.sql; then echo ok; fi')).toBeNull();
    expect(
      checkCommand(DEFAULT_RULES, 'for f in a b; do echo "kubectl delete pod $f"; done'),
    ).toBeNull();
    expect(checkCommand(DEFAULT_RULES, 'while read l; do echo "rm -rf /"; done < f')).toBeNull();
  });
});

describe("loadRules", () => {
  it("falls back to DEFAULT_RULES when the file does not exist", () => {
    expect(loadRules("/nonexistent/path/rules.json")).toEqual(DEFAULT_RULES);
  });

  it("parses rules from a real file instead of falling back to DEFAULT_RULES", () => {
    const dir = mkdtempSync(join(tmpdir(), "recallsafe-rules-"));
    const path = join(dir, "rules.json");
    const customRules: Rule[] = [
      { pattern: "foo", message: "custom foo blocked" },
      { pattern: "bar", message: "custom bar blocked" },
    ];

    try {
      writeFileSync(path, JSON.stringify(customRules), "utf8");

      const loaded = loadRules(path);

      expect(loaded).toEqual(customRules);
      expect(loaded).not.toEqual(DEFAULT_RULES);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("parses real YAML with a comment line and non-JSON list syntax", () => {
    const dir = mkdtempSync(join(tmpdir(), "recallsafe-rules-"));
    const path = join(dir, "rules.yaml");
    const yamlContent = `# edit freely, add comments
- pattern: foo
  message: custom foo blocked
- pattern: bar
  message: custom bar blocked
`;

    try {
      writeFileSync(path, yamlContent, "utf8");

      const loaded = loadRules(path);

      expect(loaded).toEqual([
        { pattern: "foo", message: "custom foo blocked" },
        { pattern: "bar", message: "custom bar blocked" },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("falls back to DEFAULT_RULES when the file contains malformed YAML", () => {
    const dir = mkdtempSync(join(tmpdir(), "recallsafe-rules-"));
    const path = join(dir, "rules.yaml");

    try {
      writeFileSync(path, "- pattern: foo\n  message: [unterminated\n", "utf8");

      expect(loadRules(path)).toEqual(DEFAULT_RULES);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("isWellFormedRules (C2)", () => {
  it("accepts a rule list whose patterns all compile as RegExp", () => {
    expect(
      isWellFormedRules([{ pattern: "foo", message: "bar" }]),
    ).toBe(true);
  });

  it("accepts a rule with a boolean caseSensitive field", () => {
    expect(
      isWellFormedRules([{ pattern: "foo", message: "bar", caseSensitive: true }]),
    ).toBe(true);
  });

  it("rejects a rule whose caseSensitive field is not a boolean", () => {
    expect(
      isWellFormedRules([
        { pattern: "foo", message: "bar", caseSensitive: "true" as unknown as boolean },
      ]),
    ).toBe(false);
  });

  it("rejects a rule list containing a syntactically invalid regex pattern", () => {
    expect(
      isWellFormedRules([
        { pattern: "foo", message: "ok" },
        { pattern: "(?<=foo", message: "this one does not compile" },
      ]),
    ).toBe(false);
  });
});

describe("Rule.caseSensitive (round 10/11)", () => {
  it("matches case-insensitively by default, same as before this field existed", () => {
    const rules: Rule[] = [{ pattern: "\\bfoo\\b", message: "foo blocked" }];
    expect(checkCommand(rules, "foo")).not.toBeNull();
    expect(checkCommand(rules, "FOO")).not.toBeNull();
  });

  it("matches only the exact case written in the pattern when caseSensitive is true", () => {
    const rules: Rule[] = [
      { pattern: "\\bfoo\\b", message: "foo blocked", caseSensitive: true },
    ];
    expect(checkCommand(rules, "foo")).not.toBeNull();
    expect(checkCommand(rules, "FOO")).toBeNull();
  });
});

describe("loadValidatedRules (C2)", () => {
  it("returns the file's own rules when every pattern is shape-valid and compiles", () => {
    const dir = mkdtempSync(join(tmpdir(), "recallsafe-rules-"));
    const path = join(dir, "rules.yaml");

    try {
      const customRules: Rule[] = [{ pattern: "foo", message: "custom foo blocked" }];
      writeFileSync(path, JSON.stringify(customRules), "utf8");

      expect(loadValidatedRules(path)).toEqual(customRules);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("falls back to DEFAULT_RULES entirely when one rule's pattern is an invalid regex, even though the rest are valid", () => {
    const dir = mkdtempSync(join(tmpdir(), "recallsafe-rules-"));
    const path = join(dir, "rules.yaml");

    try {
      writeFileSync(
        path,
        [
          "- pattern: \"\\\\bnpm\\\\s+publish\\\\b\"",
          "  message: \"npm publish blocked\"",
          "- pattern: \"(?<=foo\"",
          "  message: \"this one does not compile as a regex\"",
          "",
        ].join("\n"),
        "utf8",
      );

      const loaded = loadValidatedRules(path);

      expect(loaded).toEqual(DEFAULT_RULES);
      // The fallback must still actually enforce known-destructive commands,
      // not silently disable everything.
      expect(checkCommand(loaded, "rm -rf /")).not.toBeNull();
      expect(checkCommand(loaded, "kubectl apply -f x.yaml")).not.toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
