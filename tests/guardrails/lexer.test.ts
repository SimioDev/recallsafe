import { describe, expect, it } from "vitest";
import { analyzeCommand } from "../../src/guardrails/engine.js";
import {
  tokenize,
  type HeredocBodyToken,
  type HeredocOperatorToken,
  type QuotedToken,
  type SubstitutionToken,
  type Token,
} from "../../src/guardrails/lexer.js";

function textOf(command: string, token: { start: number; end: number }): string {
  return [...command].slice(token.start, token.end).join("");
}

function summary(command: string, tokens: Token[] = tokenize(command)): Array<[string, string]> {
  return tokens.map((token) => [token.type, textOf(command, token)]);
}

function only<T extends Token["type"]>(tokens: Token[], type: T): Array<Extract<Token, { type: T }>> {
  return tokens.filter((token): token is Extract<Token, { type: T }> => token.type === type);
}

describe("tokenize", () => {
  it("splits words, blanks and a double-quoted span", () => {
    const command = 'echo "a b" c';
    expect(summary(command)).toEqual([
      ["word", "echo"],
      ["blank", " "],
      ["quoted", '"a b"'],
      ["blank", " "],
      ["word", "c"],
    ]);
    const [quoted] = only(tokenize(command), "quoted");
    expect(quoted).toMatchObject({ quote: "double", terminated: true });
    expect(quoted.parts.map((part) => [part.type, textOf(command, part)])).toEqual([["content", "a b"]]);
  });

  it("groups operator characters and keeps statement structure", () => {
    expect(summary("a && b;c|d")).toEqual([
      ["word", "a"],
      ["blank", " "],
      ["operator", "&&"],
      ["blank", " "],
      ["word", "b"],
      ["operator", ";"],
      ["word", "c"],
      ["operator", "|"],
      ["word", "d"],
    ]);
  });

  it("never pairs a quote of one type with a quote of the other type", () => {
    const command = `echo 'x"' && rm -rf / && echo "y"`;
    const quoted = only(tokenize(command), "quoted");
    expect(quoted.map((token) => [token.quote, textOf(command, token)])).toEqual([
      ["single", `'x"'`],
      ["double", '"y"'],
    ]);
    expect(summary(command)).toContainEqual(["word", "rm"]);
  });

  it("lexes $'...' as one ANSI-C span in which \\' does not close", () => {
    const command = "echo $'\\'' && rm -rf /";
    const [quoted] = only(tokenize(command), "quoted");
    expect(quoted).toMatchObject({ quote: "ansi-c", terminated: true, contentStart: 7 });
    expect(textOf(command, quoted)).toBe("$'\\''");
  });

  it("treats a backslash-escaped quote outside quotes as part of a word", () => {
    expect(summary('echo \\" x')).toEqual([
      ["word", "echo"],
      ["blank", " "],
      ["word", '\\"'],
      ["blank", " "],
      ["word", "x"],
    ]);
  });

  it("runs an unterminated quote to the end of the input", () => {
    const command = "kubectl delete pod foo -l 'x=--dry-run=client";
    const [quoted] = only(tokenize(command), "quoted");
    expect(quoted).toMatchObject({ terminated: false, end: [...command].length });
  });

  it("recognises comments only at the start of a word", () => {
    expect(only(tokenize("echo hi # don't\nls"), "comment").map((t) => textOf("echo hi # don't\nls", t))).toEqual([
      "# don't",
    ]);
    expect(only(tokenize("echo hi;# x"), "comment")).toHaveLength(1);
    expect(only(tokenize("echo a#b"), "comment")).toHaveLength(0);
    expect(only(tokenize("echo \\ #x"), "comment")).toHaveLength(0);
  });

  it("lexes a heredoc operator and its body, and expands substitutions only for unquoted delimiters", () => {
    const quotedDelim = "cat <<'EOF'\n$(rm -rf /)\nEOF\nls";
    const quotedTokens = tokenize(quotedDelim);
    const [op] = only(quotedTokens, "heredoc-op") as HeredocOperatorToken[];
    expect(op).toMatchObject({ delimiter: "EOF", expand: false, stripTabs: false });
    const [body] = only(quotedTokens, "heredoc-body") as HeredocBodyToken[];
    expect(textOf(quotedDelim, body)).toBe("$(rm -rf /)\nEOF\n");
    expect(body).toMatchObject({ terminated: true, children: [] });
    expect(summary(quotedDelim).at(-1)).toEqual(["word", "ls"]);

    const unquotedDelim = "cat <<EOF\n$(rm -rf /)\nEOF";
    const [expanded] = only(tokenize(unquotedDelim), "heredoc-body");
    expect(expanded.children.map((child) => child.type)).toEqual(["substitution"]);
    expect((expanded.children[0] as SubstitutionToken).body).toBe("rm -rf /");
  });

  it("does not treat <<< or an arithmetic shift as a heredoc", () => {
    expect(only(tokenize("cat <<< x\nrm -rf /"), "heredoc-op")).toHaveLength(0);
    expect(only(tokenize("echo $((1<<2))\nrm -rf /"), "heredoc-op")).toHaveLength(0);
    expect(summary("echo $((1<<2))")[2]).toEqual(["arithmetic", "$((1<<2))"]);
  });

  it("re-enters the lexer for $(...) and stores the inner tokens as children", () => {
    const command = 'echo $(rm -rf "/")';
    const [sub] = only(tokenize(command), "substitution");
    expect(sub.body).toBe('rm -rf "/"');
    expect(textOf(command, sub)).toBe('$(rm -rf "/")');
    const inner = command.slice(sub.start + 2, sub.end - 1);
    expect(summary(command, sub.children).map(([type]) => type)).toEqual(
      summary(inner).map(([type]) => type),
    );
    expect(only(sub.children, "quoted")[0]).toMatchObject({ quote: "double", terminated: true });
  });

  it("ends $(...) at the first unmatched ) outside quotes and comments", () => {
    const command = 'echo "$(echo ")" (x))" done';
    const [quoted] = only(tokenize(command), "quoted") as QuotedToken[];
    const sub = quoted.parts.find((part) => part.type === "substitution") as SubstitutionToken;
    expect(sub.body).toBe('echo ")" (x)');
    expect(quoted.terminated).toBe(true);
  });

  it("lexes top-level backticks but not backticks inside double quotes", () => {
    const [top] = only(tokenize("echo `rm -rf /`"), "backtick");
    expect(top.body).toBe("rm -rf /");
    expect(top.children).not.toBeNull();
    const [quoted] = only(tokenize('echo "`rm -rf /`"'), "quoted");
    const inQuotes = quoted.parts[0];
    expect(inQuotes).toMatchObject({ type: "backtick", body: "rm -rf /", children: null });
  });

  it("stops descending at the scan depth limit", () => {
    const command = "echo " + "$(".repeat(70) + "ls" + ")".repeat(70);
    let tokens = tokenize(command);
    let depth = 0;
    for (;;) {
      const sub = tokens.find((token) => token.type === "substitution") as SubstitutionToken | undefined;
      if (sub === undefined) {
        break;
      }
      tokens = sub.children;
      depth++;
    }
    expect(depth).toBe(64);
    expect(tokens.map((token) => token.type)).toContain("depth-limit");
  });

  it("uses code-point offsets", () => {
    const command = "🎉 'a'";
    const [quoted] = only(tokenize(command), "quoted");
    expect(quoted).toMatchObject({ start: 2, end: 5, contentStart: 3, contentEnd: 4 });
  });
});

describe("views rendered from the token stream", () => {
  const views = (command: string) => {
    const { masked, revealed, nested } = analyzeCommand(command, { checks: 0, work: 0, seen: new Map() });
    return { masked, revealed, nested };
  };

  it("masks quoted content, removes delimiters and neutralizes quoted separators", () => {
    expect(views('rm -rf ";" "$HOME"')).toEqual({
      masked: 'rm -rf "x" "xxxxx"',
      revealed: "rm -rf   $HOME",
      nested: [],
    });
  });

  it("masks text-sink arguments in the revealed view", () => {
    expect(views('git commit -m "terraform destroy"').revealed).toBe("git commit -m xxxxxxxxxxxxxxxxx");
  });

  it("hides comments and heredoc bodies from both views", () => {
    expect(views("ls # rm\ncat <<E\nrm\nE")).toEqual({
      masked: "ls xxxx\ncat <<E\nxx\nx",
      revealed: "ls xxxx\ncat <<E\nxx\nx",
      nested: [],
    });
  });

  it("collects the outermost executed substitutions in source order", () => {
    expect(views('echo "$(a $(b))" `c` $((1 + $(d)))').nested).toEqual(["a $(b)", "c", "d"]);
  });
});
