export const OPENCODE_PLUGIN_SOURCE = `import { spawnSync } from "node:child_process";

function blockMessage(command) {
  const run = spawnSync("recallsafe", ["check"], {
    input: command,
    encoding: "utf8",
    timeout: 5000,
    shell: process.platform === "win32",
  });
  if (run.error || run.status !== 2) {
    return null;
  }
  return (run.stderr || "").trim() || "Blocked by RecallSafe.";
}

export default {
  id: "recallsafe",
  async server() {
    return {
      "tool.execute.before": async (input, output) => {
        if (input.tool !== "bash" && input.tool !== "shell") {
          return;
        }
        const command = output && output.args && output.args.command;
        if (typeof command !== "string") {
          return;
        }
        const message = blockMessage(command);
        if (message) {
          throw new Error(message);
        }
      },
    };
  },
  async setup(ctx) {
    await ctx.shell.hook("create.before", (event) => {
      const message = blockMessage(event.command);
      if (message) {
        throw new Error(message);
      }
    });
  },
};
`;
