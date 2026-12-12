import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendEntry } from "../../src/memory/store.js";
import { recordUsage } from "../../src/quota/tracker.js";
import { runStatus } from "../../src/commands/status.js";
import { DEFAULT_RULES } from "../../src/guardrails/rules.js";

describe("runStatus", () => {
  let fakeHome: string;
  let originalHome: string | undefined;
  let dir: string;

  beforeEach(() => {
    fakeHome = mkdtempSync(join(tmpdir(), "recallsafe-status-"));
    originalHome = process.env.HOME;
    process.env.HOME = fakeHome;
    dir = join(fakeHome, ".recallsafe");
    mkdirSync(dir, { recursive: true });
  });

  afterEach(() => {
    process.env.HOME = originalHome;
    rmSync(fakeHome, { recursive: true, force: true });
  });

  it("reports zeroed counts and no entries when ~/.recallsafe has no state files yet", () => {
    const output = runStatus();

    expect(output).toContain("Memory entries: 0");
    expect(output).toContain("no entries yet");
    expect(output).toContain("Quota today (UTC): 0 tokens");
    expect(output).toContain("Quota this week (UTC): 0 tokens");
    expect(output).toMatch(/Guardrail rules loaded: \d+/);
  });

  it("reports memory entry count and the most recent entry's timestamp/cwd", () => {
    const memoryPath = join(dir, "memory.jsonl");
    appendEntry(memoryPath, {
      timestamp: "2026-01-01T00:00:00.000Z",
      cwd: "/project-older",
      text: "older entry",
      embedding: null,
    });
    appendEntry(memoryPath, {
      timestamp: "2026-06-15T12:30:00.000Z",
      cwd: "/project-newest",
      text: "newest entry",
      embedding: null,
    });

    const output = runStatus();

    expect(output).toContain("Memory entries: 2");
    expect(output).toContain("2026-06-15T12:30:00.000Z");
    expect(output).toContain("/project-newest");
    expect(output).not.toContain("/project-older");
  });

  it("reports today/week quota totals from getQuotaSummary, labeled as UTC", () => {
    const quotaPath = join(dir, "quota.jsonl");
    recordUsage(quotaPath, {
      usage: {
        input_tokens: 10,
        output_tokens: 5,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
    });
    recordUsage(quotaPath, {
      usage: {
        input_tokens: 20,
        output_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
    });

    const output = runStatus();

    expect(output).toContain("Quota today (UTC): 35 tokens");
    expect(output).toContain("Quota this week (UTC): 35 tokens");
  });

  it("reports the loaded guardrail rule count from rules.yaml", () => {
    const rulesPath = join(dir, "rules.yaml");
    writeFileSync(rulesPath, '[{"pattern":"one","message":"a"},{"pattern":"two","message":"b"}]');

    const output = runStatus();

    expect(output).toContain("Guardrail rules loaded: 2");
  });

  it("reports the DEFAULT_RULES count, not the invalid file's raw entry count, when rules.yaml has one rule with an invalid regex pattern (C2)", () => {
    const rulesPath = join(dir, "rules.yaml");
    writeFileSync(
      rulesPath,
      JSON.stringify([
        { pattern: "one", message: "a" },
        { pattern: "(?<=foo", message: "invalid regex, does not compile" },
      ]),
    );

    const output = runStatus();

    // The file has 2 raw entries, but one doesn't compile as a regex, so
    // the whole file is invalid and status must report the DEFAULT_RULES
    // fallback count, not a stale "2" that would claim health while
    // enforcement has actually fallen back.
    expect(output).toContain(`Guardrail rules loaded: ${DEFAULT_RULES.length}`);
    // Exact match on "2", not a substring match: as DEFAULT_RULES grows past
    // 19 entries, "Guardrail rules loaded: 2" is also a substring of the
    // correct "...loaded: 2<more digits>" fallback count, so the digit must
    // not be followed by another digit.
    expect(output).not.toMatch(/Guardrail rules loaded: 2(?!\d)/);
  });

  it("skips malformed lines in memory.jsonl without crashing", () => {
    const memoryPath = join(dir, "memory.jsonl");
    writeFileSync(memoryPath, "not valid json\n");
    appendEntry(memoryPath, {
      timestamp: "2026-03-01T00:00:00.000Z",
      cwd: "/project",
      text: "valid entry",
      embedding: null,
    });

    const output = runStatus();

    expect(output).toContain("Memory entries: 1");
    expect(output).toContain("/project");
  });

  it("includes a pacing line once there's at least one complete prior week of quota history", () => {
    const quotaPath = join(dir, "quota.jsonl");
    const priorWeek = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
    appendFileSync(
      quotaPath,
      `${JSON.stringify({
        timestamp: priorWeek,
        input_tokens: 700,
        output_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      })}\n`,
      "utf8",
    );

    const output = runStatus();

    expect(output).toMatch(/Pacing this week: \d+\.\d+x your usual daily rate \(based on 1 prior week of local history\)/);
  });

  it("omits the pacing line entirely when there's no prior-week history yet", () => {
    const output = runStatus();

    expect(output).not.toContain("Pacing this week");
  });
});
