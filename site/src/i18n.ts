export type Lang = "en" | "es";

export interface Copy {
  htmlLang: string;
  title: string;
  description: string;
  skip: string;
  nav: { github: string; npm: string; other: string; otherHref: string };
  hero: {
    h1: string;
    sub: string;
    installLabel: string;
    copy: string;
    copied: string;
    repo: string;
  };
  demo: {
    caption: string;
    chipsLabel: string;
    inputLabel: string;
    placeholder: string;
    run: string;
    blocked: string;
    notRun: string;
    passed: string;
    passedNote: string;
    reduced: string;
  };
  catches: {
    h2: string;
    lead: string;
    groups: { name: string; items: string }[];
    proof: { big: string; small: string }[];
  };
  how: {
    h2: string;
    steps: { title: string; text: string }[];
    rulesH3: string;
    rulesText: string;
    rulesFile: string;
  };
  extras: {
    h2: string;
    memoryH3: string;
    memoryText: string;
    memoryFile: string;
    quotaH3: string;
    quotaText: string;
    quotaFile: string;
  };
  limits: {
    h2: string;
    lead: string;
    items: string[];
    closing: string;
  };
  install: {
    h2: string;
    steps: { title: string; text: string; code?: string }[];
    note: string;
  };
  footer: { tagline: string; issues: string; contributing: string; license: string };
}

const RULES_SAMPLE = `- pattern: \\bkubectl\\s+delete\\s+ns\\s+prod\\b
  message: |
    Deleting the prod namespace is blocked.
    Ask a human first.`;

export const RULES_YAML = RULES_SAMPLE;

export const copy: Record<Lang, Copy> = {
  en: {
    htmlLang: "en",
    title: "RecallSafe: stop Claude Code before it breaks something",
    description:
      "RecallSafe checks every Bash command Claude Code wants to run against local rules and blocks the destructive ones. Memory and quota tracking included. Open source, no cloud.",
    skip: "Skip to content",
    nav: { github: "GitHub", npm: "npm", other: "Español", otherHref: "es/" },
    hero: {
      h1: "RecallSafe stops Claude Code before it breaks something.",
      sub: "Every Bash command Claude Code wants to run is checked against your local rules first. The destructive ones are blocked, with the reason. Nothing leaves your machine.",
      installLabel: "Install",
      copy: "Copy",
      copied: "Copied",
      repo: "View on GitHub",
    },
    demo: {
      caption: "This is the real guardrail engine, running in your browser. Try a command.",
      chipsLabel: "Commands to try",
      inputLabel: "Command to check",
      placeholder: "type any command",
      run: "Check",
      blocked: "Blocked",
      notRun: "exit 2: the command was not run",
      passed: "Allowed",
      passedNote: "no rule matched, Claude Code runs it",
      reduced: "Showing a finished example because your system asks for less motion.",
    },
    catches: {
      h2: "What it blocks",
      lead: "49 rules across a dozen categories. Solid everyday coverage, not an enterprise policy engine.",
      groups: [
        {
          name: "Git",
          items:
            "`git push --force`, plus `+main` and `:main` refspecs, to main, master, develop or release. `git reset --hard`. `git clean -fd`.",
        },
        {
          name: "Files and disks",
          items:
            "`rm -rf` on a root path. `find` with `-delete` or `-exec rm` on `/` or `~`. `dd`, `mkfs`, `parted` on a raw device. `chmod 777`. Deleting `.ssh`, `.aws` or `.kube`.",
        },
        {
          name: "Infrastructure",
          items:
            "`kubectl` writes. Docker Swarm writes. `terraform destroy` and `apply -destroy`, also with `tofu`. `helm uninstall`. `docker system prune`.",
        },
        {
          name: "Data",
          items:
            "`DROP TABLE` and `DROP DATABASE`. `redis-cli FLUSHALL`. `mongosh` dropping a database. `mongorestore --drop`.",
        },
        {
          name: "Cloud",
          items:
            "`aws s3 rm --recursive`. `aws ec2 terminate-instances`. `gcloud` and `az` deleting instances, groups or VMs.",
        },
        {
          name: "Shells and supply chain",
          items:
            "`curl`, `wget` or `base64` piped into a shell. `kill -9` on critical processes. `systemctl stop` on critical services. `npm unpublish`, `cargo yank`.",
        },
      ],
      proof: [
        { big: "59 of 59", small: "destructive commands blocked in the benchmark" },
        { big: "0 of 53", small: "safe commands blocked by mistake" },
        { big: "600+", small: "automated tests, including bypass attempts" },
      ],
    },
    how: {
      h2: "How it decides",
      steps: [
        {
          title: "Claude Code asks to run a command",
          text: "A PreToolUse hook hands the command to RecallSafe before anything executes.",
        },
        {
          title: "RecallSafe reads it like a shell would",
          text: "A tokenizer, not a plain regex, understands quotes, comments, heredocs, `$(...)`, backticks, `eval`, `bash -c` and `ssh host '...'`, up to 8 levels deep. So `echo \"rm -rf /\"` passes and `rm${IFS}-rf${IFS}/` does not.",
        },
        {
          title: "Local rules decide",
          text: "If a rule matches, the hook exits with code 2 and Claude Code shows the reason instead of running the command. Everything else passes untouched.",
        },
      ],
      rulesH3: "The rules are a file you can edit",
      rulesText:
        "Rules live in a YAML file on your machine. Add the things your own infrastructure needs, like a protected namespace or a production stack name.",
      rulesFile: "~/.recallsafe/rules.yaml",
    },
    extras: {
      h2: "Also in the box",
      memoryH3: "Memory across sessions",
      memoryText:
        "When a session ends, RecallSafe embeds what you worked on with a local ONNX model and stores it in a file. The next time you open Claude Code in the same folder, it reminds you of the relevant context.",
      memoryFile: "~/.recallsafe/memory.jsonl",
      quotaH3: "Quota and pace",
      quotaText:
        "It adds up the tokens from each session's own transcript into a local history, and compares this week's pace with your own average. No account, no cloud.",
      quotaFile: "~/.recallsafe/quota.jsonl",
    },
    limits: {
      h2: "A seatbelt, not a lock",
      lead: "RecallSafe catches accidental damage. It is a heuristic layer, not a sandbox, and it says so.",
      items: [
        "Literal text piped into a shell, like `echo 'rm -rf /' | sh`, is not caught.",
        "A command built from variables at runtime, like `x=rm; $x -rf /`, is not caught.",
        "Running a script file is not inspected, only the command line.",
        "Cloud and database rules cover the most common invocations, not every one.",
      ],
      closing:
        "If you need a hard boundary, run the agent in a container or a VM, or with credentials that cannot do the damage in the first place.",
    },
    install: {
      h2: "Start in two minutes",
      steps: [
        {
          title: "Install it globally",
          text: "Global, not through npx: the hook needs recallsafe on your normal PATH.",
          code: "npm install -g recallsafe",
        },
        {
          title: "Register the hooks",
          text: "It merges four hooks into your Claude Code settings without touching the ones you already have. Running it twice is safe.",
          code: "recallsafe init",
        },
        {
          title: "Open a new Claude Code session and try it",
          text: "Ask it to run `terraform destroy`. It is harmless to try even if Terraform is not installed.",
        },
      ],
      note: "Works with Claude Code only. Needs Node 22.12 or later.",
    },
    footer: {
      tagline: "Local-first guardrails, memory and quota tracking for Claude Code.",
      issues: "Report a bug or suggest a rule",
      contributing: "Contributing",
      license: "MIT license",
    },
  },
  es: {
    htmlLang: "es",
    title: "RecallSafe: frena a Claude Code antes de que rompa algo",
    description:
      "RecallSafe revisa cada comando Bash que Claude Code quiere ejecutar contra reglas locales y bloquea los destructivos. Incluye memoria y registro de cuota. Código abierto, sin nube.",
    skip: "Saltar al contenido",
    nav: { github: "GitHub", npm: "npm", other: "English", otherHref: "../" },
    hero: {
      h1: "RecallSafe frena a Claude Code antes de que rompa algo.",
      sub: "Cada comando Bash que Claude Code quiere ejecutar se revisa primero contra tus reglas locales. Los destructivos se bloquean, con el motivo. Nada sale de tu máquina.",
      installLabel: "Instalar",
      copy: "Copiar",
      copied: "Copiado",
      repo: "Ver en GitHub",
    },
    demo: {
      caption: "Este es el motor real de guardarraíles, corriendo en tu navegador. Prueba un comando.",
      chipsLabel: "Comandos para probar",
      inputLabel: "Comando a revisar",
      placeholder: "escribe cualquier comando",
      run: "Revisar",
      blocked: "Bloqueado",
      notRun: "exit 2: el comando no se ejecutó",
      passed: "Permitido",
      passedNote: "ninguna regla coincide, Claude Code lo ejecuta",
      reduced: "Mostramos un ejemplo ya terminado porque tu sistema pide menos movimiento.",
    },
    catches: {
      h2: "Qué bloquea",
      lead: "49 reglas en una docena de categorías. Buena cobertura del día a día, no un motor de políticas empresarial.",
      groups: [
        {
          name: "Git",
          items:
            "`git push --force`, y también los refspecs `+main` y `:main`, hacia main, master, develop o release. `git reset --hard`. `git clean -fd`.",
        },
        {
          name: "Archivos y discos",
          items:
            "`rm -rf` sobre una ruta raíz. `find` con `-delete` o `-exec rm` sobre `/` o `~`. `dd`, `mkfs`, `parted` sobre un dispositivo crudo. `chmod 777`. Borrar `.ssh`, `.aws` o `.kube`.",
        },
        {
          name: "Infraestructura",
          items:
            "Escrituras con `kubectl`. Escrituras en Docker Swarm. `terraform destroy` y `apply -destroy`, también con `tofu`. `helm uninstall`. `docker system prune`.",
        },
        {
          name: "Datos",
          items:
            "`DROP TABLE` y `DROP DATABASE`. `redis-cli FLUSHALL`. `mongosh` tirando una base de datos. `mongorestore --drop`.",
        },
        {
          name: "Nube",
          items:
            "`aws s3 rm --recursive`. `aws ec2 terminate-instances`. `gcloud` y `az` borrando instancias, grupos o VMs.",
        },
        {
          name: "Shells y cadena de suministro",
          items:
            "`curl`, `wget` o `base64` canalizados a una shell. `kill -9` sobre procesos críticos. `systemctl stop` sobre servicios críticos. `npm unpublish`, `cargo yank`.",
        },
      ],
      proof: [
        { big: "59 de 59", small: "comandos destructivos bloqueados en el benchmark" },
        { big: "0 de 53", small: "comandos seguros bloqueados por error" },
        { big: "600+", small: "tests automáticos, con intentos de evasión incluidos" },
      ],
    },
    how: {
      h2: "Cómo decide",
      steps: [
        {
          title: "Claude Code pide ejecutar un comando",
          text: "Un hook PreToolUse le entrega el comando a RecallSafe antes de que se ejecute nada.",
        },
        {
          title: "RecallSafe lo lee como lo leería una shell",
          text: "Un tokenizador, no una regex simple, entiende comillas, comentarios, heredocs, `$(...)`, backticks, `eval`, `bash -c` y `ssh host '...'`, hasta 8 niveles de profundidad. Por eso `echo \"rm -rf /\"` pasa y `rm${IFS}-rf${IFS}/` no.",
        },
        {
          title: "Deciden las reglas locales",
          text: "Si una regla coincide, el hook sale con código 2 y Claude Code muestra el motivo en vez de ejecutar el comando. Todo lo demás pasa sin tocarse.",
        },
      ],
      rulesH3: "Las reglas son un archivo que puedes editar",
      rulesText:
        "Las reglas viven en un archivo YAML en tu máquina. Agrega lo que necesite tu propia infraestructura, como un namespace protegido o el nombre de un stack de producción.",
      rulesFile: "~/.recallsafe/rules.yaml",
    },
    extras: {
      h2: "Y además incluye",
      memoryH3: "Memoria entre sesiones",
      memoryText:
        "Al cerrar una sesión, RecallSafe vectoriza en qué trabajaste con un modelo ONNX local y lo guarda en un archivo. La próxima vez que abras Claude Code en esa carpeta, te recuerda el contexto relevante.",
      memoryFile: "~/.recallsafe/memory.jsonl",
      quotaH3: "Cuota y ritmo",
      quotaText:
        "Suma los tokens del transcript de cada sesión en un historial local, y compara el ritmo de esta semana con tu propio promedio. Sin cuenta, sin nube.",
      quotaFile: "~/.recallsafe/quota.jsonl",
    },
    limits: {
      h2: "Un cinturón de seguridad, no un candado",
      lead: "RecallSafe atrapa el daño accidental. Es una capa heurística, no un sandbox, y lo dice abiertamente.",
      items: [
        "El texto literal canalizado a una shell, como `echo 'rm -rf /' | sh`, no se detecta.",
        "Un comando armado con variables en tiempo de ejecución, como `x=rm; $x -rf /`, no se detecta.",
        "Correr un archivo de script no se inspecciona, solo la línea de comando.",
        "Las reglas de nube y de bases de datos cubren las invocaciones más comunes, no todas.",
      ],
      closing:
        "Si necesitas una frontera dura, corre el agente en un contenedor o una VM, o con credenciales que no puedan hacer el daño desde el principio.",
    },
    install: {
      h2: "Empieza en dos minutos",
      steps: [
        {
          title: "Instálalo de forma global",
          text: "Global, no con npx: el hook necesita encontrar recallsafe en tu PATH normal.",
          code: "npm install -g recallsafe",
        },
        {
          title: "Registra los hooks",
          text: "Mezcla cuatro hooks en tu configuración de Claude Code sin tocar los que ya tienes. Correrlo dos veces es seguro.",
          code: "recallsafe init",
        },
        {
          title: "Abre una sesión nueva de Claude Code y pruébalo",
          text: "Pídele que corra `terraform destroy`. Es inofensivo probarlo aunque no tengas Terraform instalado.",
        },
      ],
      note: "Funciona solo con Claude Code. Requiere Node 22.12 o superior.",
    },
    footer: {
      tagline: "Guardarraíles, memoria y registro de cuota para Claude Code, todo en local.",
      issues: "Reportar un bug o proponer una regla",
      contributing: "Contribuir",
      license: "Licencia MIT",
    },
  },
};
