import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handleMessage, type McpDeps } from "../../src/mcp/server.js";

const CLI = resolve(__dirname, "../../dist/cli.js");

function fakeEmbed(text: string): Promise<number[]> {
  const lower = text.toLowerCase();
  return Promise.resolve([lower.includes("database") ? 1 : 0, lower.includes("deploy") ? 1 : 0, 0.1]);
}

describe("memory MCP handler", () => {
  let dir: string;
  let deps: McpDeps;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "recallsafe-mcp-"));
    deps = {
      memoryPath: join(dir, "memory.jsonl"),
      defaultCwd: "/work/app",
      version: "9.9.9",
      embedText: fakeEmbed,
      now: () => new Date("2026-12-19T10:00:00Z"),
    };
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const call = (name: string, args: object) =>
    handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, deps) as Promise<{
      result: { content: { text: string }[]; isError?: boolean };
    }>;

  it("answers initialize with tools capability and echoes the protocol version", async () => {
    const response = (await handleMessage(
      { jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-11-25" } },
      deps,
    )) as { result: { protocolVersion: string; capabilities: object; serverInfo: { version: string } } };
    expect(response.result.protocolVersion).toBe("2025-11-25");
    expect(response.result.capabilities).toEqual({ tools: {} });
    expect(response.result.serverInfo.version).toBe("9.9.9");
  });

  it("lists the three memory tools", async () => {
    const response = (await handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" }, deps)) as {
      result: { tools: { name: string }[] };
    };
    expect(response.result.tools.map((t) => t.name)).toEqual(["recall_memory", "save_memory", "recent_memory"]);
  });

  it("saves a note and recalls it by meaning, scoped to the project", async () => {
    await call("save_memory", { text: "Moved the database to Postgres 17" });
    await call("save_memory", { text: "Fixed the deploy pipeline" });
    await call("save_memory", { text: "Database work in another repo", cwd: "/work/other" });

    const stored = readFileSync(deps.memoryPath, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(stored[0]).toMatchObject({ cwd: "/work/app", timestamp: "2026-12-19T10:00:00.000Z" });

    const recalled = await call("recall_memory", { query: "what happened with the database?", limit: 1 });
    expect(recalled.result.content[0].text).toContain("Postgres 17");
    expect(recalled.result.content[0].text).not.toContain("another repo");

    const everywhere = await call("recall_memory", { query: "database", all_projects: true, limit: 5 });
    expect(everywhere.result.content[0].text).toContain("another repo");
  });

  it("lists recent notes newest first and rejects empty input", async () => {
    deps.now = () => new Date("2026-12-18T00:00:00Z");
    await call("save_memory", { text: "older note" });
    deps.now = () => new Date("2026-12-19T00:00:00Z");
    await call("save_memory", { text: "newer note" });
    const recent = await call("recent_memory", {});
    expect(recent.result.content[0].text.indexOf("newer note")).toBeLessThan(
      recent.result.content[0].text.indexOf("older note"),
    );
    expect((await call("save_memory", { text: "  " })).result.isError).toBe(true);
    expect((await call("recall_memory", {})).result.isError).toBe(true);
  });

  it("ignores notifications and reports unknown methods", async () => {
    expect(await handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, deps)).toBeNull();
    const response = (await handleMessage({ jsonrpc: "2.0", id: 5, method: "nope" }, deps)) as {
      error: { code: number };
    };
    expect(response.error.code).toBe(-32601);
  });
});

describe("memory MCP server with the official MCP client", () => {
  it("connects over stdio, lists tools and calls one", async () => {
    const home = mkdtempSync(join(tmpdir(), "recallsafe-mcp-e2e-"));
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [CLI, "mcp"],
      env: { ...process.env, HOME: home } as Record<string, string>,
      cwd: home,
    });
    const client = new Client({ name: "recallsafe-test", version: "0.0.0" });
    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toContain("recall_memory");
      const result = (await client.callTool({ name: "recent_memory", arguments: {} })) as {
        content: { text: string }[];
      };
      expect(result.content[0].text).toBe("No matching memory notes.");
    } finally {
      await client.close();
      rmSync(home, { recursive: true, force: true });
    }
  }, 30_000);
});
