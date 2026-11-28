import { appendFileSync } from "node:fs";

function truncateDetail(detail: string): string {
  const cleaned = detail.replace(/\n/g, " ").trim();
  if (cleaned.length > 60) {
    return `${cleaned.slice(0, 57)}...`;
  }
  return cleaned;
}

export function recordAction(bufferPath: string, toolName: string, detail: string): void {
  const truncated = truncateDetail(detail);
  const line = truncated ? `${toolName}: ${truncated}` : toolName;
  appendFileSync(bufferPath, `${line}\n`, { encoding: "utf8", mode: 0o600 });
}
