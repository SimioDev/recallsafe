type HookCommand = { type?: unknown; command?: unknown };

type MatcherGroup = {
  matcher?: unknown;
  hooks?: unknown;
};

export function mergeHookEntry(
  settings: object,
  event: string,
  matcher: string,
  command: string,
): object {
  const next = structuredClone(settings) as Record<string, unknown>;
  const hooks = isRecord(next.hooks) ? next.hooks : {};
  const groups: MatcherGroup[] = Array.isArray(hooks[event])
    ? (hooks[event] as MatcherGroup[])
    : [];

  const group = groups.find((g) => g.matcher === matcher);
  if (!group) {
    groups.push({ matcher, hooks: [{ type: "command", command }] });
  } else {
    const entries: HookCommand[] = Array.isArray(group.hooks)
      ? (group.hooks as HookCommand[])
      : [];
    const exists = entries.some(
      (h) => h.type === "command" && h.command === command,
    );
    if (!exists) {
      entries.push({ type: "command", command });
    }
    group.hooks = entries;
  }

  hooks[event] = groups;
  next.hooks = hooks;
  return next;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
