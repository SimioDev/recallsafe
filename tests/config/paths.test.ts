import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ensureInitialized, getRecallSafeDir } from "../../src/config/paths.js";
import { DEFAULT_RULES, loadRules } from "../../src/guardrails/rules.js";

describe("paths", () => {
  let fakeHome: string;
  let originalHome: string | undefined;

  beforeEach(() => {
    fakeHome = mkdtempSync(join(tmpdir(), "recallsafe-home-"));
    originalHome = process.env.HOME;
    process.env.HOME = fakeHome;
  });

  afterEach(() => {
    process.env.HOME = originalHome;
    rmSync(fakeHome, { recursive: true, force: true });
  });

  describe("getRecallSafeDir", () => {
    it("returns ~/.recallsafe under $HOME", () => {
      expect(getRecallSafeDir()).toBe(join(fakeHome, ".recallsafe"));
    });
  });

  describe("ensureInitialized", () => {
    it("creates the directory and all three state files", () => {
      ensureInitialized();

      const dir = join(fakeHome, ".recallsafe");
      expect(existsSync(dir)).toBe(true);
      expect(existsSync(join(dir, "rules.yaml"))).toBe(true);
      expect(readFileSync(join(dir, "memory.jsonl"), "utf8")).toBe("");
      expect(readFileSync(join(dir, "quota.jsonl"), "utf8")).toBe("");
    });

    it("creates all three state files owner-only (0600)", () => {
      ensureInitialized();

      const dir = join(fakeHome, ".recallsafe");
      for (const name of ["rules.yaml", "memory.jsonl", "quota.jsonl"]) {
        expect(statSync(join(dir, name)).mode & 0o777).toBe(0o600);
      }
    });

    it("tightens pre-existing world-readable state files to 0600", () => {
      const dir = join(fakeHome, ".recallsafe");
      mkdirSync(dir, { recursive: true });
      for (const name of ["rules.yaml", "memory.jsonl", "quota.jsonl"]) {
        writeFileSync(join(dir, name), "");
        chmodSync(join(dir, name), 0o644);
      }

      ensureInitialized();

      for (const name of ["rules.yaml", "memory.jsonl", "quota.jsonl"]) {
        expect(statSync(join(dir, name)).mode & 0o777).toBe(0o600);
      }
    });

    it("writes rules.yaml that loadRules reads back as DEFAULT_RULES", () => {
      ensureInitialized();

      const rulesPath = join(fakeHome, ".recallsafe", "rules.yaml");
      expect(loadRules(rulesPath)).toEqual(DEFAULT_RULES);
    });

    it("writes rules.yaml with a genuine comment line, not JSON-with-a-.yaml-extension", () => {
      ensureInitialized();

      const rulesPath = join(fakeHome, ".recallsafe", "rules.yaml");
      const content = readFileSync(rulesPath, "utf8");

      expect(content.split("\n").some((line) => line.trimStart().startsWith("#"))).toBe(true);
      expect(() => JSON.parse(content)).toThrow();
    });

    it("does not overwrite an already-edited rules.yaml on repeat calls", () => {
      ensureInitialized();

      const rulesPath = join(fakeHome, ".recallsafe", "rules.yaml");
      const edited = '[{"pattern":"custom","message":"mine"}]';
      writeFileSync(rulesPath, edited);

      ensureInitialized();

      expect(readFileSync(rulesPath, "utf8")).toBe(edited);
    });

    it("does not overwrite existing memory.jsonl or quota.jsonl", () => {
      ensureInitialized();

      const dir = join(fakeHome, ".recallsafe");
      writeFileSync(join(dir, "memory.jsonl"), '{"a":1}\n');
      writeFileSync(join(dir, "quota.jsonl"), '{"b":2}\n');

      ensureInitialized();

      expect(readFileSync(join(dir, "memory.jsonl"), "utf8")).toBe('{"a":1}\n');
      expect(readFileSync(join(dir, "quota.jsonl"), "utf8")).toBe('{"b":2}\n');
    });
  });
});
