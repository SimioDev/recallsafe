import { describe, expect, it } from "vitest";
import { commandNameEnds, textCommandEnds, textFlagEnds } from "../../src/guardrails/anchors.js";
import { surfaceOf } from "../../src/guardrails/engine.js";

const SHELLS = ["bash", "sh", "zsh", "dash", "ksh", "ash"];

describe("nested-execution name anchors", () => {
  it.each<[string, number[]]>([
    ["x; /bin/bash -c y", [12]],
    ["$(bash -c y)", [6]],
    ["x)bash -c y", [6]],
    ["cat <<E\nbash -c x\nE\nsh -c y", [22]],
    ['echo "bash -c y"', []],
    ['"$(bash -c y)"', []],
    ["$HOME/bin/bash -c y", []],
    ["bash\\ -c y", []],
  ])("finds shell names in %j", (command, ends) => {
    expect(commandNameEnds(surfaceOf(command), SHELLS, true)).toEqual(ends);
  });

  it.each<[string, number[]]>([
    ["echo\\ bash -c y", [10]],
    ["a sh -c y", [4]],
    ["cat << bash -c y", [11]],
    ["a<bash -c y", []],
  ])("keeps the historical boundary set, not the lexer's, in %j", (command, ends) => {
    expect(commandNameEnds(surfaceOf(command), SHELLS, true)).toEqual(ends);
  });

  it.each<[string, number[]]>([
    ["eval x", [4]],
    ["`eval x`", [5]],
    ["x\\;eval y", [7]],
    ["a/eval x", []],
    ["evals x", []],
  ])("finds eval without a directory in %j", (command, ends) => {
    expect(commandNameEnds(surfaceOf(command), ["eval"], false)).toEqual(ends);
  });
});

describe("text-sink command anchors", () => {
  it.each<[string, number[]]>([
    ["if grep -q x f; then echo y; fi", [7, 25]],
    ["env echo x", [8]],
    ["A=x;echo echo y", [13]],
    ["A=a\\ echo x", [9]],
    ["a\\\necho x", [7]],
    ['rm -rf grep "$HOME"', []],
    ['A="a b" sudo echo "x"', []],
    ['x\r echo "q"', []],
    ["/usr/bin/env echo x", []],
  ])("finds sinks in command position in %j", (command, ends) => {
    expect(textCommandEnds(surfaceOf(command))).toEqual(ends);
  });

  it("stays linear when assignment values span later separators", () => {
    const surface = surfaceOf(";A=x A=x".repeat(30000) + " echo y");
    const start = performance.now();
    const ends = textCommandEnds(surface);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(ends).toEqual([[...";A=x A=x".repeat(30000)].length + 5]);
  });
});

describe("text-sink flag anchors", () => {
  it.each<[string, number[]]>([
    ['git commit -am"x"', [14]],
    ["x --message=y", [11]],
    ["x -tm 'y'", [5]],
    ["x -k$y", [4]],
    ["x \\ -m y", [6]],
    ["-t x", [2]],
    ["x -m1", []],
  ])("finds sink flags in %j", (command, ends) => {
    expect(textFlagEnds(surfaceOf(command))).toEqual(ends);
  });
});
