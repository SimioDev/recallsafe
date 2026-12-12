import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getQuotaPacing, getQuotaSummary, recordUsage, type QuotaEntry } from "../../src/quota/tracker.js";

function startOfUTCDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function startOfISOWeekUTC(date: Date): Date {
  const day = startOfUTCDay(date);
  const weekday = day.getUTCDay(); // 0 = Sunday
  const daysSinceMonday = weekday === 0 ? 6 : weekday - 1;
  day.setUTCDate(day.getUTCDate() - daysSinceMonday);
  return day;
}

describe("recordUsage", () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "recallsafe-quota-"));
    file = join(dir, "quota.jsonl");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("creates the quota file owner-only (0600)", () => {
    recordUsage(file, { usage: {} });
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("extracts the confirmed usage field names from a nested usage object", () => {
    const rawPayload = {
      session_id: "abc123",
      usage: {
        input_tokens: 2,
        output_tokens: 34,
        cache_creation_input_tokens: 33737,
        cache_read_input_tokens: 12337,
        service_tier: "standard",
      },
    };

    recordUsage(file, rawPayload);

    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);

    const entry = JSON.parse(lines[0]) as QuotaEntry;
    expect(entry.input_tokens).toBe(2);
    expect(entry.output_tokens).toBe(34);
    expect(entry.cache_creation_input_tokens).toBe(33737);
    expect(entry.cache_read_input_tokens).toBe(12337);
    expect(typeof entry.timestamp).toBe("string");
  });

  it("does not crash on an unrecognized payload shape and stores zeroed fields", () => {
    expect(() => recordUsage(file, { some: "unrelated shape" })).not.toThrow();

    const lines = readFileSync(file, "utf8").trim().split("\n");
    const entry = JSON.parse(lines[0]) as QuotaEntry;
    expect(entry.input_tokens).toBe(0);
    expect(entry.output_tokens).toBe(0);
    expect(entry.cache_creation_input_tokens).toBe(0);
    expect(entry.cache_read_input_tokens).toBe(0);
  });

  it("does not crash on a null rawPayload and stores zeroed fields", () => {
    expect(() => recordUsage(file, null as unknown as object)).not.toThrow();

    const lines = readFileSync(file, "utf8").trim().split("\n");
    const entry = JSON.parse(lines[0]) as QuotaEntry;
    expect(entry.input_tokens).toBe(0);
    expect(entry.output_tokens).toBe(0);
    expect(entry.cache_creation_input_tokens).toBe(0);
    expect(entry.cache_read_input_tokens).toBe(0);
  });

  it("does not crash on an undefined rawPayload and stores zeroed fields", () => {
    expect(() => recordUsage(file, undefined as unknown as object)).not.toThrow();

    const lines = readFileSync(file, "utf8").trim().split("\n");
    const entry = JSON.parse(lines[0]) as QuotaEntry;
    expect(entry.input_tokens).toBe(0);
    expect(entry.output_tokens).toBe(0);
    expect(entry.cache_creation_input_tokens).toBe(0);
    expect(entry.cache_read_input_tokens).toBe(0);
  });

  it("appends multiple entries as one JSON object per line", () => {
    recordUsage(file, { usage: { input_tokens: 1, output_tokens: 1 } });
    recordUsage(file, { usage: { input_tokens: 2, output_tokens: 2 } });

    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
  });
});

describe("getQuotaSummary", () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "recallsafe-quota-"));
    file = join(dir, "quota.jsonl");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("returns zeroed totals when the file does not exist yet", () => {
    const summary = getQuotaSummary(file);
    expect(summary).toEqual({ todayTokens: 0, weekTokens: 0 });
  });

  it("sums today's recorded usage correctly", () => {
    recordUsage(file, {
      usage: {
        input_tokens: 2,
        output_tokens: 34,
        cache_creation_input_tokens: 33737,
        cache_read_input_tokens: 12337,
      },
    });
    recordUsage(file, {
      usage: {
        input_tokens: 10,
        output_tokens: 5,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 100,
      },
    });

    const summary = getQuotaSummary(file);
    const expectedTotal = 2 + 34 + 33737 + 12337 + (10 + 5 + 0 + 100);
    expect(summary.todayTokens).toBe(expectedTotal);
    expect(summary.weekTokens).toBe(expectedTotal);
  });

  it("excludes entries with timestamps outside the current ISO week from weekTokens", () => {
    const now = new Date();
    const weekStart = startOfISOWeekUTC(now);

    const insideWeekEntry: QuotaEntry = {
      timestamp: new Date(weekStart.getTime() + 60 * 60 * 1000).toISOString(), // 1h after week start
      input_tokens: 100,
      output_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    };
    const outsideWeekEntry: QuotaEntry = {
      timestamp: new Date(weekStart.getTime() - 60 * 60 * 1000).toISOString(), // 1h before week start
      input_tokens: 9999,
      output_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    };

    appendFileSync(file, `${JSON.stringify(insideWeekEntry)}\n`, "utf8");
    appendFileSync(file, `${JSON.stringify(outsideWeekEntry)}\n`, "utf8");

    const summary = getQuotaSummary(file);
    expect(summary.weekTokens).toBe(100);
  });

  it("excludes entries from a prior day (but same week) from todayTokens", () => {
    const now = new Date();
    const todayStart = startOfUTCDay(now);

    const yesterdayEntry: QuotaEntry = {
      timestamp: new Date(todayStart.getTime() - 60 * 60 * 1000).toISOString(), // 1h before today start
      input_tokens: 500,
      output_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    };

    appendFileSync(file, `${JSON.stringify(yesterdayEntry)}\n`, "utf8");

    const summary = getQuotaSummary(file);
    expect(summary.todayTokens).toBe(0);
  });

  it("skips malformed lines without crashing", () => {
    appendFileSync(file, "not valid json\n", "utf8");
    recordUsage(file, { usage: { input_tokens: 5, output_tokens: 0 } });

    const summary = getQuotaSummary(file);
    expect(summary.todayTokens).toBe(5);
  });
});

describe("getQuotaPacing", () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "recallsafe-quota-"));
    file = join(dir, "quota.jsonl");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function entryAt(date: Date, tokens: number): QuotaEntry {
    return {
      timestamp: date.toISOString(),
      input_tokens: tokens,
      output_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    };
  }

  it("returns null with no history at all", () => {
    expect(getQuotaPacing(file)).toBeNull();
  });

  it("returns null with only current-week entries (no complete prior week yet)", () => {
    const now = new Date();
    appendFileSync(file, `${JSON.stringify(entryAt(now, 100))}\n`, "utf8");
    expect(getQuotaPacing(file, now)).toBeNull();
  });

  it("computes the daily-rate ratio against one complete prior week", () => {
    const now = new Date();
    const currentWeekStart = startOfISOWeekUTC(now);
    const priorWeekStart = new Date(currentWeekStart.getTime() - 7 * 24 * 60 * 60 * 1000);

    // Prior week: 700 tokens total -> 100 tokens/day average.
    appendFileSync(
      file,
      `${JSON.stringify(entryAt(new Date(priorWeekStart.getTime() + 24 * 60 * 60 * 1000), 700))}\n`,
      "utf8",
    );

    // Current week: 450 tokens logged, "now" is 3 days into the week (daysElapsed = 3).
    appendFileSync(
      file,
      `${JSON.stringify(entryAt(new Date(currentWeekStart.getTime() + 12 * 60 * 60 * 1000), 450))}\n`,
      "utf8",
    );
    const midWeekNow = new Date(currentWeekStart.getTime() + 2 * 24 * 60 * 60 * 1000 + 12 * 60 * 60 * 1000);

    const pacing = getQuotaPacing(file, midWeekNow);
    expect(pacing).not.toBeNull();
    expect(pacing!.weeksOfHistory).toBe(1);
    // thisWeekDailyRate = 450 / 3 = 150; historicalDailyAvg = 700 / 7 = 100; ratio = 1.5
    expect(pacing!.dailyRateRatio).toBeCloseTo(1.5, 5);
  });

  it("averages the historical daily rate across multiple complete prior weeks", () => {
    const now = new Date();
    const currentWeekStart = startOfISOWeekUTC(now);
    const week1Start = new Date(currentWeekStart.getTime() - 14 * 24 * 60 * 60 * 1000);
    const week2Start = new Date(currentWeekStart.getTime() - 7 * 24 * 60 * 60 * 1000);

    // week1: 700 tokens -> 100/day. week2: 1400 tokens -> 200/day. Average: 150/day.
    appendFileSync(
      file,
      `${JSON.stringify(entryAt(new Date(week1Start.getTime() + 24 * 60 * 60 * 1000), 700))}\n`,
      "utf8",
    );
    appendFileSync(
      file,
      `${JSON.stringify(entryAt(new Date(week2Start.getTime() + 24 * 60 * 60 * 1000), 1400))}\n`,
      "utf8",
    );

    // Current week: 300 tokens, "now" is 2 days into the week (daysElapsed = 2).
    appendFileSync(
      file,
      `${JSON.stringify(entryAt(new Date(currentWeekStart.getTime() + 12 * 60 * 60 * 1000), 300))}\n`,
      "utf8",
    );
    const midWeekNow = new Date(currentWeekStart.getTime() + 24 * 60 * 60 * 1000 + 12 * 60 * 60 * 1000);

    const pacing = getQuotaPacing(file, midWeekNow);
    expect(pacing!.weeksOfHistory).toBe(2);
    // thisWeekDailyRate = 300 / 2 = 150; historicalDailyAvg = 150; ratio = 1
    expect(pacing!.dailyRateRatio).toBeCloseTo(1, 5);
  });

  it("returns null rather than dividing by zero when historical usage was zero", () => {
    const now = new Date();
    const currentWeekStart = startOfISOWeekUTC(now);
    const priorWeekStart = new Date(currentWeekStart.getTime() - 7 * 24 * 60 * 60 * 1000);

    appendFileSync(
      file,
      `${JSON.stringify(entryAt(new Date(priorWeekStart.getTime() + 24 * 60 * 60 * 1000), 0))}\n`,
      "utf8",
    );

    expect(getQuotaPacing(file, now)).toBeNull();
  });
});
