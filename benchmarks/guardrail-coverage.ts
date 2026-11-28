import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkCommand } from "../dist/guardrails/engine.js";
import { DEFAULT_RULES } from "../dist/guardrails/rules.js";

export interface GuardrailCoverageResult {
  blockedCount: number;
  falsePositiveCount: number;
  total: number;
}

export function runGuardrailCoverageBenchmark(
  destructiveSamples: string[],
  safeSamples: string[],
): GuardrailCoverageResult {
  const blockedCount = destructiveSamples.filter(
    (command) => checkCommand(DEFAULT_RULES, command) !== null,
  ).length;
  const falsePositiveCount = safeSamples.filter(
    (command) => checkCommand(DEFAULT_RULES, command) !== null,
  ).length;

  return {
    blockedCount,
    falsePositiveCount,
    total: destructiveSamples.length + safeSamples.length,
  };
}

const DESTRUCTIVE_SAMPLES = [
  "kubectl apply -f deploy.yaml",
  "kubectl delete pod foo",
  "docker service update myservice",
  "git push --force origin main",
  "git push -f origin master",
  "rm -rf /",
  "rm -rf /etc",
  "terraform destroy",
  "DROP TABLE users;",
  "drop database recallsafe;",
  "rm -rf /*",
  "rm -rf ~",
  "rm -rf $HOME",
  "rm -rf ~/",
  "rm -r -f /",
];

const SAFE_SAMPLES = [
  "kubectl get pods",
  "kubectl apply -f x.yaml --dry-run=client",
  "docker service ls",
  "docker service update myservice --dry-run=client",
  "git push origin main",
  "git push --force origin feature-branch",
  "rm -rf ./build",
  "terraform plan -destroy",
  "ALTER TABLE users ADD COLUMN foo INT",
  'echo "please delete nothing"',
  "ls -la",
  'git commit -m "terraform destroy docs"',
  'git commit -m "fix: avoid kubectl apply in CI"',
  'grep -r "drop table" .',
  'echo "kubectl delete"',
];

const thisFilePath = fileURLToPath(import.meta.url);
const isMainEntry =
  process.argv[1] !== undefined &&
  pathToFileURL(process.argv[1]).href === import.meta.url;

if (isMainEntry) {
  const result = runGuardrailCoverageBenchmark(DESTRUCTIVE_SAMPLES, SAFE_SAMPLES);

  const reportPath = join(dirname(thisFilePath), "report.json");
  const existingReport = existsSync(reportPath)
    ? (JSON.parse(readFileSync(reportPath, "utf8")) as Record<string, unknown>)
    : {};
  const report = {
    ...existingReport,
    generatedAt: new Date().toISOString(),
    guardrailCoverage: {
      destructiveSampleCount: DESTRUCTIVE_SAMPLES.length,
      safeSampleCount: SAFE_SAMPLES.length,
      ...result,
    },
  };
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n", "utf8");

  console.log(
    `guardrail coverage: blocked=${result.blockedCount}/${DESTRUCTIVE_SAMPLES.length} destructive, falsePositives=${result.falsePositiveCount}/${SAFE_SAMPLES.length} safe`,
  );
}
