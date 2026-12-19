import { checkCommand } from "../../../src/guardrails/engine";
import { DEFAULT_RULES } from "../../../src/guardrails/rules";

const root = document.querySelector<HTMLElement>("[data-demo-root]");
const out = document.getElementById("term-out");
const form = document.getElementById("term-form") as HTMLFormElement | null;
const input = document.getElementById("term-input") as HTMLInputElement | null;

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let userTookOver = false;

function line(className: string, text: string): HTMLElement {
  const el = document.createElement("div");
  el.className = `ln ${className}`;
  el.textContent = text;
  out?.appendChild(el);
  return el;
}

function evaluate(command: string): string | null {
  try {
    return checkCommand(DEFAULT_RULES, command);
  } catch {
    return "Command blocked: the scanner could not analyze it.";
  }
}

function show(command: string): void {
  if (!root || !out) return;
  line("cmd", command);
  const message = evaluate(command);
  if (message !== null) {
    const block = document.createElement("div");
    block.className = "ln verdict blocked";
    const head = document.createElement("strong");
    head.textContent = root.dataset.blocked ?? "Blocked";
    const body = document.createElement("span");
    body.textContent = message;
    const exit = document.createElement("em");
    exit.textContent = root.dataset.notRun ?? "exit 2";
    block.append(head, body, exit);
    out.appendChild(block);
  } else {
    const ok = document.createElement("div");
    ok.className = "ln verdict passed";
    const head = document.createElement("strong");
    head.textContent = root.dataset.passed ?? "Allowed";
    const body = document.createElement("span");
    body.textContent = root.dataset.passedNote ?? "";
    ok.append(head, body);
    out.appendChild(ok);
  }
  while (out.children.length > 8) out.firstElementChild?.remove();
  out.scrollTop = out.scrollHeight;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function autoplay(): Promise<void> {
  const command = "terraform destroy";
  if (!input) return;
  if (reducedMotion) {
    show(command);
    return;
  }
  await sleep(600);
  for (let i = 1; i <= command.length; i++) {
    if (userTookOver) {
      input.value = "";
      return;
    }
    input.value = command.slice(0, i);
    await sleep(55);
  }
  await sleep(380);
  if (userTookOver) {
    input.value = "";
    return;
  }
  input.value = "";
  show(command);
}

form?.addEventListener("submit", (event) => {
  event.preventDefault();
  userTookOver = true;
  const command = input?.value.trim() ?? "";
  if (command === "") return;
  show(command);
  if (input) input.value = "";
});

input?.addEventListener("focus", () => {
  userTookOver = true;
});

document.querySelectorAll<HTMLButtonElement>(".chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    userTookOver = true;
    if (input) input.value = "";
    show(chip.dataset.cmd ?? "");
  });
});

document.querySelectorAll<HTMLButtonElement>("button.copy").forEach((button) => {
  button.addEventListener("click", async () => {
    const target = document.querySelector(button.dataset.copy ?? "");
    const original = button.textContent;
    try {
      await navigator.clipboard.writeText(target?.textContent ?? "");
      button.textContent = button.dataset.copied ?? "Copied";
      setTimeout(() => {
        button.textContent = original;
      }, 1600);
    } catch {
      button.textContent = original;
    }
  });
});

void autoplay();
