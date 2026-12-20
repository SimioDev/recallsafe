import type { APIRoute } from "astro";
import { copy, LANGS } from "../i18n";
import { pageUrl } from "../lib";

const names = { en: "English", es: "Español", fr: "Français" } as const;

export const GET: APIRoute = ({ site }) => {
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  const c = copy.en;
  const repo = "https://github.com/SimioDev/recallsafe";
  const body = [
    "# RecallSafe",
    "",
    `> ${c.description} Guardrails for Claude Code, plus Cursor, opencode and Gemini CLI in beta; memory for any MCP agent in beta; quota tracking for Claude Code. MIT license.`,
    "",
    "RecallSafe is a command-line tool installed with `npm install -g recallsafe` and registered with `recallsafe init`. It adds three things, all stored as local files under ~/.recallsafe/: guardrails that block destructive Bash commands, semantic memory across sessions, and a local token-usage history. Other agents use the memory through the `recallsafe mcp` server; quota tracking works with Claude Code only.",
    "",
    "## Documentation",
    "",
    `- [Project page, English](${pageUrl(site!, base, "en")}): overview, live guardrail demo, install steps and FAQ`,
    `- [Changelog](${pageUrl(site!, base, "en", "changelog/")}): what changed in each version`,
    `- [Full text for language models](${new URL(`${base}/llms-full.txt`, site!).href}): the whole page as plain markdown`,
    `- [README](${repo}#readme): quickstart, configuration and benchmarks`,
    `- [Architecture and known gaps](${repo}/blob/main/docs/ARCHITECTURE.md): how the guardrail engine works and what it cannot catch`,
    "",
    "## Translations",
    "",
    ...LANGS.filter((l) => l !== "en").map((l) => `- [${names[l]}](${pageUrl(site!, base, l)})`),
    "",
    "## Source",
    "",
    `- [GitHub repository](${repo}): code, issues and contributing guide`,
    "- [npm package](https://www.npmjs.com/package/recallsafe): releases",
    "",
  ].join("\n");
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
