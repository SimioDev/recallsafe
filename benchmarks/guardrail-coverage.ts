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

// Original 6-rule-era coverage (kubectl, Docker Swarm, git force-push,
// rm -rf, terraform destroy, DROP TABLE/DATABASE).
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

  // Filesystem / disk safety (dd, mkfs, parted, sgdisk)
  "dd if=/dev/zero of=/dev/sda bs=1M",
  "mkfs.ext4 /dev/sdb1",
  "parted /dev/sda mklabel gpt",
  "sgdisk --zap-all /dev/sda",

  // Permissions (chmod 777, recursive chmod/chown on a system root path)
  "chmod 777 /var/www/html",
  "chmod -R 777 /",
  "chown -R root:root /etc",

  // Credential/sensitive-path destruction
  "rm -rf ~/.ssh",
  "rm -f ~/.aws/credentials",
  "> ~/.kube/config",

  // Process-killing
  "pkill -9 -f '.*'",
  "killall -9 sshd",
  "kill -9 1",

  // Service management
  "systemctl stop sshd",
  "systemctl disable docker",
  "service networking stop",

  // Package-registry publish/unpublish
  "npm unpublish my-pkg@1.0.0",
  "cargo yank --vers 1.0.0 my-crate",
  "gem yank my-gem -v 1.0.0",
  "dotnet nuget delete my-pkg 1.0.0 --source nuget.org",

  // Plain Docker + Helm
  "docker system prune -a",
  "docker volume prune",
  "docker rm -f $(docker ps -aq)",
  "docker kill $(docker ps -aq)",
  "docker rmi -f $(docker images -q)",
  "helm uninstall my-release",

  // Database CLIs (Redis, MongoDB, MySQL)
  "redis-cli FLUSHALL",
  "redis-cli -h localhost FLUSHDB",
  "mongosh --eval 'db.dropDatabase()'",
  "mongorestore --drop ./dump",
  "mysqladmin -u root -p drop mydb",

  // Basic cloud CLI (AWS, GCP, Azure)
  "aws s3 rm s3://bucket/ --recursive",
  "aws s3 rb s3://bucket --force",
  "aws s3 sync ./local s3://bucket --delete",
  "aws ec2 terminate-instances --instance-ids i-1234567890",
  "aws rds delete-db-instance --db-instance-identifier mydb --skip-final-snapshot",
  "gcloud compute instances delete my-vm",
  "gcloud sql instances delete my-sql-instance",
  "az vm delete --name my-vm --resource-group my-rg",
  "az group delete --name my-rg",

  // Expanded git safety
  "git reset --hard HEAD~3",
  "git clean -fd",
  "git branch -D main",
  "git branch -D origin/release/1.2",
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

  // Filesystem / disk safety lookalikes
  "dd if=/dev/zero of=/dev/null bs=1M",
  "mkfs.ext4 ./disk.img",
  "parted /dev/sda print",
  "sgdisk -p /dev/sda",

  // Permissions lookalikes
  "chmod 755 app.sh",
  "chmod -R 644 ./src",
  "chown -R user:user ./project",

  // Credential/sensitive-path lookalikes
  "rm -rf ./node_modules",
  "cat ~/.ssh/config",
  "echo 'x' >> ~/.aws/credentials",

  // Process-killing lookalikes
  "pkill -9 -f myapp",
  "killall -9 my-custom-worker",
  "kill -9 12345",

  // Service management lookalikes
  "systemctl stop myapp.service",
  "systemctl restart sshd",
  "service myapp stop",

  // Package-registry lookalikes
  "npm publish",
  "cargo yank --vers 1.0.0 --undo my-crate",
  "gem push my-gem-1.0.0.gem",

  // Plain Docker + Helm lookalikes
  "docker system df",
  "docker rm -f my-container",
  "docker rmi -f my-image:latest",
  "helm uninstall my-release --dry-run",
  "docker volume ls",

  // Database CLI lookalikes
  "redis-cli GET mykey",
  "mongosh --eval 'db.users.find()'",
  "mongorestore ./dump",
  "mysqladmin -u root -p status",

  // Cloud CLI lookalikes
  "aws s3 rm s3://bucket/key.txt",
  "aws s3 sync ./local s3://bucket",
  "aws ec2 stop-instances --instance-ids i-1234567890",
  "aws rds delete-db-instance --db-instance-identifier mydb --final-db-snapshot-identifier mydb-final",
  "gcloud compute instances stop my-vm",
  "az vm stop --name my-vm --resource-group my-rg",

  // Expanded git safety lookalikes
  "git reset --soft HEAD~3",
  "git clean -n -fd",
  "git branch -d feature-branch",
  "git branch -D feature-branch",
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
