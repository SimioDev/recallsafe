import { afterEach, describe, expect, it, vi } from "vitest";
import { runRulesEdit } from "../../src/commands/rulesEdit.js";

describe("runRulesEdit", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("spawns the editor on the rules file when EDITOR is set", () => {
    const spawner = vi.fn();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    runRulesEdit("vim", "/home/user/.recallsafe/rules.yaml", spawner);

    expect(spawner).toHaveBeenCalledOnce();
    expect(spawner).toHaveBeenCalledWith("vim", ["/home/user/.recallsafe/rules.yaml"]);
    expect(log).not.toHaveBeenCalled();
  });

  it("prints the rules path without spawning when EDITOR is unset", () => {
    const spawner = vi.fn();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    runRulesEdit(undefined, "/home/user/.recallsafe/rules.yaml", spawner);

    expect(spawner).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith("/home/user/.recallsafe/rules.yaml");
  });
});
