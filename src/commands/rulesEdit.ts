export function runRulesEdit(
  editorEnv: string | undefined,
  rulesPath: string,
  spawner: (cmd: string, args: string[]) => void,
): void {
  if (editorEnv) {
    spawner(editorEnv, [rulesPath]);
    return;
  }

  console.log(rulesPath);
}
