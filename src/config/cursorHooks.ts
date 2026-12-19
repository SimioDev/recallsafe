type HookEntry = { command?: unknown };

export const CURSOR_HOOK_EVENT = "beforeShellExecution";
export const CURSOR_HOOK_COMMAND = "recallsafe check --format cursor";

export function mergeCursorHook(config: object): object {
  const next = structuredClone(config) as Record<string, unknown>;
  const hooks =
    typeof next.hooks === "object" && next.hooks !== null && !Array.isArray(next.hooks)
      ? (next.hooks as Record<string, unknown>)
      : {};
  const entries: HookEntry[] = Array.isArray(hooks[CURSOR_HOOK_EVENT])
    ? (hooks[CURSOR_HOOK_EVENT] as HookEntry[])
    : [];
  if (!entries.some((entry) => entry.command === CURSOR_HOOK_COMMAND)) {
    entries.push({ command: CURSOR_HOOK_COMMAND });
  }
  hooks[CURSOR_HOOK_EVENT] = entries;
  next.hooks = hooks;
  if (next.version === undefined) {
    next.version = 1;
  }
  return next;
}
