import { describe, expect, it } from "vitest";
import { mergeHookEntry } from "../../src/config/settingsMerge.js";

const CMD = "recallsafe hook pre-tool";

describe("mergeHookEntry", () => {
  it("adds a new hooks[event] group to empty settings", () => {
    const result = mergeHookEntry({}, "PreToolUse", "Bash", CMD);

    expect(result).toEqual({
      hooks: {
        PreToolUse: [
          { matcher: "Bash", hooks: [{ type: "command", command: CMD }] },
        ],
      },
    });
  });

  it("keeps an existing unrelated hook on the same event with a different matcher", () => {
    const existing = {
      hooks: {
        PreToolUse: [
          { matcher: "Write", hooks: [{ type: "command", command: "other-tool" }] },
        ],
      },
    };

    const result = mergeHookEntry(existing, "PreToolUse", "Bash", CMD);

    expect(result).toEqual({
      hooks: {
        PreToolUse: [
          { matcher: "Write", hooks: [{ type: "command", command: "other-tool" }] },
          { matcher: "Bash", hooks: [{ type: "command", command: CMD }] },
        ],
      },
    });
  });

  it("does not duplicate the hook when the same matcher is already present", () => {
    const existing = {
      hooks: {
        PreToolUse: [
          { matcher: "Bash", hooks: [{ type: "command", command: CMD }] },
        ],
      },
    };

    const result = mergeHookEntry(existing, "PreToolUse", "Bash", CMD);

    expect(result).toEqual(existing);
  });

  it("is a no-op on the second identical call", () => {
    const once = mergeHookEntry({}, "PreToolUse", "Bash", CMD);
    const twice = mergeHookEntry(once, "PreToolUse", "Bash", CMD);

    expect(twice).toEqual(once);
  });

  it("appends to an existing matcher group when the command differs", () => {
    const existing = {
      hooks: {
        PreToolUse: [
          { matcher: "Bash", hooks: [{ type: "command", command: "other-tool" }] },
        ],
      },
    };

    const result = mergeHookEntry(existing, "PreToolUse", "Bash", CMD);

    expect(result).toEqual({
      hooks: {
        PreToolUse: [
          {
            matcher: "Bash",
            hooks: [
              { type: "command", command: "other-tool" },
              { type: "command", command: CMD },
            ],
          },
        ],
      },
    });
  });

  it("preserves unrelated top-level settings and other events", () => {
    const existing = {
      model: "opus",
      hooks: {
        Stop: [{ matcher: "", hooks: [{ type: "command", command: "notify" }] }],
      },
    };

    const result = mergeHookEntry(existing, "PreToolUse", "Bash", CMD);

    expect(result).toEqual({
      model: "opus",
      hooks: {
        Stop: [{ matcher: "", hooks: [{ type: "command", command: "notify" }] }],
        PreToolUse: [
          { matcher: "Bash", hooks: [{ type: "command", command: CMD }] },
        ],
      },
    });
  });

  it("does not mutate the input object", () => {
    const existing = {
      hooks: {
        PreToolUse: [
          { matcher: "Write", hooks: [{ type: "command", command: "other-tool" }] },
        ],
      },
    };
    const snapshot = JSON.parse(JSON.stringify(existing));

    const result = mergeHookEntry(existing, "PreToolUse", "Bash", CMD);

    expect(existing).toEqual(snapshot);
    expect(result).not.toBe(existing);
  });
});
