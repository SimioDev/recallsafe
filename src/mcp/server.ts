import { createInterface } from "node:readline";
import { embed } from "../memory/embeddings.js";
import { appendEntry, search, type MemoryEntry } from "../memory/store.js";

export interface McpDeps {
  memoryPath: string;
  defaultCwd: string;
  version: string;
  embedText?: (text: string) => Promise<number[] | null>;
  now?: () => Date;
}

type JsonRpcId = string | number | null;

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: JsonRpcId;
  method?: string;
  params?: Record<string, unknown>;
}

const MAX_LIMIT = 20;

const TOOLS = [
  {
    name: "recall_memory",
    description:
      "Search RecallSafe's local memory of past coding sessions by meaning. Scoped to the current project unless all_projects is true.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "What you want to remember, in plain words." },
        cwd: { type: "string", description: "Project directory to search. Defaults to the server's working directory." },
        all_projects: { type: "boolean", description: "Search every project instead of only one." },
        limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT, description: "Maximum results (default 5)." },
      },
      required: ["query"],
    },
  },
  {
    name: "save_memory",
    description:
      "Save a short note about what was done or decided in this project to RecallSafe's local memory, so a later session can recall it.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "The note to remember. Never include secrets." },
        cwd: { type: "string", description: "Project directory the note belongs to. Defaults to the server's working directory." },
      },
      required: ["text"],
    },
  },
  {
    name: "recent_memory",
    description: "List the most recent RecallSafe memory notes for a project, newest first.",
    inputSchema: {
      type: "object",
      properties: {
        cwd: { type: "string", description: "Project directory. Defaults to the server's working directory." },
        limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT, description: "Maximum results (default 5)." },
      },
    },
  },
];

function text(content: string, isError = false) {
  return { content: [{ type: "text", text: content }], ...(isError ? { isError: true } : {}) };
}

function format(entries: MemoryEntry[]): string {
  if (entries.length === 0) {
    return "No matching memory notes.";
  }
  return entries.map((entry) => `- [${entry.timestamp}] (${entry.cwd}) ${entry.text}`).join("\n");
}

function limitFrom(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) ? Math.min(Math.max(value, 1), MAX_LIMIT) : 5;
}

async function callTool(name: unknown, args: Record<string, unknown>, deps: McpDeps) {
  const embedText = deps.embedText ?? ((value: string) => embed(value));
  const cwd = typeof args.cwd === "string" && args.cwd.length > 0 ? args.cwd : deps.defaultCwd;

  if (name === "recall_memory") {
    if (typeof args.query !== "string" || args.query.trim() === "") {
      return text("recall_memory needs a non-empty query.", true);
    }
    const queryEmbedding = await embedText(args.query);
    const scope = args.all_projects === true ? undefined : cwd;
    return text(format(search(deps.memoryPath, queryEmbedding, { cwd: scope, topK: limitFrom(args.limit) })));
  }

  if (name === "save_memory") {
    if (typeof args.text !== "string" || args.text.trim() === "") {
      return text("save_memory needs a non-empty text.", true);
    }
    const note = args.text.trim();
    appendEntry(deps.memoryPath, {
      timestamp: (deps.now ?? (() => new Date()))().toISOString(),
      cwd,
      text: note,
      embedding: await embedText(note),
    });
    return text(`Saved to RecallSafe memory for ${cwd}.`);
  }

  if (name === "recent_memory") {
    return text(format(search(deps.memoryPath, null, { cwd, topK: limitFrom(args.limit) })));
  }

  return text(`Unknown tool: ${String(name)}`, true);
}

export async function handleMessage(message: JsonRpcRequest, deps: McpDeps): Promise<object | null> {
  const id = message.id ?? null;
  const isNotification = message.id === undefined;
  const reply = (result: object) => ({ jsonrpc: "2.0", id, result });
  const fail = (code: number, msg: string) => ({ jsonrpc: "2.0", id, error: { code, message: msg } });

  switch (message.method) {
    case "initialize": {
      const requested = message.params?.protocolVersion;
      return reply({
        protocolVersion: typeof requested === "string" ? requested : "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "recallsafe", version: deps.version },
        instructions:
          "RecallSafe memory: use recall_memory at the start of a task to find what was done before in this project, and save_memory to record decisions worth keeping.",
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS });
    case "tools/call": {
      const params = message.params ?? {};
      const args =
        typeof params.arguments === "object" && params.arguments !== null
          ? (params.arguments as Record<string, unknown>)
          : {};
      try {
        return reply(await callTool(params.name, args, deps));
      } catch (error) {
        return reply(text(`RecallSafe memory error: ${(error as Error).message}`, true));
      }
    }
    default:
      return isNotification ? null : fail(-32601, `Method not found: ${String(message.method)}`);
  }
}

export function runMcpServer(deps: McpDeps): void {
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    if (line.trim() === "") {
      return;
    }
    let message: JsonRpcRequest;
    try {
      message = JSON.parse(line) as JsonRpcRequest;
    } catch {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`,
      );
      return;
    }
    void handleMessage(message, deps).then((response) => {
      if (response !== null) {
        process.stdout.write(`${JSON.stringify(response)}\n`);
      }
    });
  });
}
