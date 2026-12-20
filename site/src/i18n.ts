export type Lang = "en" | "es" | "fr";

export const LANGS: Lang[] = ["en", "es", "fr"];

export interface Copy {
  htmlLang: string;
  title: string;
  description: string;
  skip: string;
  nav: { github: string; npm: string; language: string };
  ogLocale: string;
  changelog: {
    nav: string;
    title: string;
    lead: string;
    note: string;
    metaTitle: string;
    metaDescription: string;
    latest: string;
    viewOnNpm: string;
    sections: Record<string, string>;
  };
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
  faq: { h2: string; items: { q: string; a: string }[] };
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
    title: "RecallSafe: stop your coding agent before it breaks something",
    description:
      "Open-source guardrails for AI coding agents: blocks destructive Bash commands with local rules, plus local memory any agent can use. No cloud.",
    skip: "Skip to content",
    nav: { github: "GitHub", npm: "npm", language: "Language" },
    ogLocale: "en_US",
    changelog: {
      nav: "Changelog",
      title: "Changelog",
      lead: "What changed in each release of RecallSafe.",
      note: "Release notes are written in English.",
      metaTitle: "RecallSafe changelog: what changed in each version",
      metaDescription:
        "Release notes for every RecallSafe version: new guardrail rules, fixes and supported agents.",
      latest: "Latest release",
      viewOnNpm: "View on npm",
      sections: { Added: "Added", Changed: "Changed", Fixed: "Fixed", Removed: "Removed", Security: "Security" },
    },
    hero: {
      h1: "RecallSafe stops your coding agent before it breaks something.",
      sub: "Every Bash command your agent wants to run, in Claude Code, Cursor, opencode or Gemini CLI, is checked against your local rules first. The destructive ones are blocked, with the reason. Nothing leaves your machine.",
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
      passedNote: "no rule matched, the agent runs it",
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
          title: "Your agent asks to run a command",
          text: "A hook (PreToolUse in Claude Code, beforeShellExecution in Cursor, a plugin in opencode, BeforeTool in Gemini CLI) hands the command to RecallSafe before anything executes.",
        },
        {
          title: "RecallSafe reads it like a shell would",
          text: "A tokenizer, not a plain regex, understands quotes, comments, heredocs, `$(...)`, backticks, `eval`, `bash -c` and `ssh host '...'`, up to 8 levels deep. So `echo \"rm -rf /\"` passes and `rm${IFS}-rf${IFS}/` does not.",
        },
        {
          title: "Local rules decide",
          text: "If a rule matches, the hook blocks it and the agent shows the reason instead of running the command. Everything else passes untouched.",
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
        "When a session ends, RecallSafe embeds what you worked on with a local ONNX model and stores it in a file. The next time you open Claude Code in the same folder, it reminds you of the relevant context. Cursor, opencode and any other MCP agent can search and save the same memory through recallsafe mcp.",
      memoryFile: "~/.recallsafe/memory.jsonl",
      quotaH3: "Quota and pace (Claude Code)",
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
          text: "It merges four hooks into your Claude Code settings without touching the ones you already have. Using Cursor, opencode or Gemini CLI? Add --agent cursor, --agent opencode or --agent gemini.",
          code: "recallsafe init",
        },
        {
          title: "Open a new agent session and try it",
          text: "Ask it to run `terraform destroy`. It is harmless to try even if Terraform is not installed.",
        },
      ],
      note: "Guardrails: Claude Code, plus Cursor, opencode and Gemini CLI in beta. Memory: Claude Code, plus any MCP agent in beta. Quota: Claude Code. Needs Node 22.12 or later.",
    },
    faq: {
      h2: "Questions people ask",
      items: [
        {
          q: "What is RecallSafe?",
          a: "RecallSafe is an open-source command-line tool for AI coding agents. It checks every Bash command your agent wants to run against local rules and blocks the destructive ones, remembers what you worked on across sessions, and keeps a local history of your token usage. It runs on your own machine.",
        },
        {
          q: "Does it work with Cursor, opencode, Gemini CLI or other coding agents?",
          a: "The guardrails do, in beta: run recallsafe init --agent cursor, --agent opencode or --agent gemini, or call recallsafe check from any agent that can run a command before a shell command. Memory works with any MCP agent through recallsafe mcp (beta). Quota tracking is still Claude Code only, because it reads its session transcripts.",
        },
        {
          q: "Does RecallSafe send my commands or code anywhere?",
          a: "No. The rules, the memory and the quota history are plain files under ~/.recallsafe/. The only network request is a one-time download of the Xenova/all-MiniLM-L6-v2 embedding model from Hugging Face, the first time memory needs it. After that it works offline.",
        },
        {
          q: "Can it stop every dangerous command?",
          a: "No. It is a seatbelt, not a lock. It does not catch literal text piped into a shell, commands built from variables at runtime, or script files. If you need a hard boundary, run the agent in a container or a VM, or with credentials that cannot do the damage.",
        },
        {
          q: "How do I add my own rules?",
          a: "Run recallsafe rules edit to open ~/.recallsafe/rules.yaml. Each rule is a regular expression plus the message the agent shows when it matches.",
        },
        {
          q: "How is it different from Claude Code's permissions and sandbox?",
          a: "They solve related problems and you can use them together. A sandbox limits what a process can reach at the operating-system level. RecallSafe reads the command text before it runs and tells Claude Code why it was blocked, so the agent can pick a safer alternative.",
        },
        {
          q: "Does it slow my agent down?",
          a: "The check itself takes well under a millisecond (median 0.09 ms in the in-process benchmark). Each hook call also pays Node's process start-up time, which has not been benchmarked end to end.",
        },
        {
          q: "Is it free?",
          a: "Yes. RecallSafe is free and open source under the MIT license.",
        },
      ],
    },
    footer: {
      tagline: "Local-first guardrails and memory for AI coding agents.",
      issues: "Report a bug or suggest a rule",
      contributing: "Contributing",
      license: "MIT license",
    },
  },
  es: {
    htmlLang: "es",
    title: "RecallSafe: frena a tu agente de IA antes de que rompa algo",
    description:
      "Guardarraíles de código abierto para agentes de IA: bloquea comandos Bash destructivos con reglas locales, más memoria local para cualquier agente. Sin nube.",
    skip: "Saltar al contenido",
    nav: { github: "GitHub", npm: "npm", language: "Idioma" },
    ogLocale: "es_ES",
    changelog: {
      nav: "Changelog",
      title: "Historial de cambios",
      lead: "Qué cambió en cada versión de RecallSafe.",
      note: "Las notas de versión están en inglés.",
      metaTitle: "Historial de cambios de RecallSafe: qué cambió en cada versión",
      metaDescription:
        "Notas de cada versión de RecallSafe: nuevas reglas de guardarraíles, correcciones y agentes compatibles.",
      latest: "Última versión",
      viewOnNpm: "Ver en npm",
      sections: { Added: "Añadido", Changed: "Cambiado", Fixed: "Corregido", Removed: "Eliminado", Security: "Seguridad" },
    },
    hero: {
      h1: "RecallSafe frena a tu agente de código antes de que rompa algo.",
      sub: "Cada comando Bash que tu agente quiere ejecutar, en Claude Code, Cursor, opencode o Gemini CLI, se revisa primero contra tus reglas locales. Los destructivos se bloquean, con el motivo. Nada sale de tu máquina.",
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
      passedNote: "ninguna regla coincide, el agente lo ejecuta",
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
          title: "Tu agente pide ejecutar un comando",
          text: "Un hook (PreToolUse en Claude Code, beforeShellExecution en Cursor, un plugin en opencode, BeforeTool en Gemini CLI) le entrega el comando a RecallSafe antes de que se ejecute nada.",
        },
        {
          title: "RecallSafe lo lee como lo leería una shell",
          text: "Un tokenizador, no una regex simple, entiende comillas, comentarios, heredocs, `$(...)`, backticks, `eval`, `bash -c` y `ssh host '...'`, hasta 8 niveles de profundidad. Por eso `echo \"rm -rf /\"` pasa y `rm${IFS}-rf${IFS}/` no.",
        },
        {
          title: "Deciden las reglas locales",
          text: "Si una regla coincide, el hook lo bloquea y el agente muestra el motivo en vez de ejecutar el comando. Todo lo demás pasa sin tocarse.",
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
        "Al cerrar una sesión, RecallSafe vectoriza en qué trabajaste con un modelo ONNX local y lo guarda en un archivo. La próxima vez que abras Claude Code en esa carpeta, te recuerda el contexto relevante. Cursor, opencode y cualquier otro agente con MCP pueden buscar y guardar en la misma memoria con recallsafe mcp.",
      memoryFile: "~/.recallsafe/memory.jsonl",
      quotaH3: "Cuota y ritmo (Claude Code)",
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
          text: "Mezcla cuatro hooks en tu configuración de Claude Code sin tocar los que ya tienes. ¿Usas Cursor, opencode o Gemini CLI? Agrega --agent cursor, --agent opencode o --agent gemini.",
          code: "recallsafe init",
        },
        {
          title: "Abre una sesión nueva de tu agente y pruébalo",
          text: "Pídele que corra `terraform destroy`. Es inofensivo probarlo aunque no tengas Terraform instalado.",
        },
      ],
      note: "Guardarraíles: Claude Code, y Cursor, opencode y Gemini CLI en beta. Memoria: Claude Code, y cualquier agente con MCP en beta. Cuota: Claude Code. Requiere Node 22.12 o superior.",
    },
    faq: {
      h2: "Preguntas frecuentes",
      items: [
        {
          q: "¿Qué es RecallSafe?",
          a: "RecallSafe es una herramienta de línea de comandos de código abierto para agentes de código con IA. Revisa cada comando Bash que tu agente quiere ejecutar contra reglas locales y bloquea los destructivos, recuerda en qué trabajaste entre sesiones y lleva un historial local de tu consumo de tokens. Funciona en tu propia máquina.",
        },
        {
          q: "¿Funciona con Cursor, opencode, Gemini CLI u otros agentes de código?",
          a: "Los guardarraíles sí, en beta: ejecuta recallsafe init --agent cursor, --agent opencode o --agent gemini, o llama a recallsafe check desde cualquier agente que pueda ejecutar un comando antes de un comando de shell. La memoria funciona con cualquier agente con MCP mediante recallsafe mcp (beta). El registro de cuota sigue siendo solo para Claude Code, porque lee sus transcripts de sesión.",
        },
        {
          q: "¿RecallSafe envía mis comandos o mi código a algún lado?",
          a: "No. Las reglas, la memoria y el historial de cuota son archivos simples en ~/.recallsafe/. La única petición de red es la descarga única del modelo de embeddings Xenova/all-MiniLM-L6-v2 desde Hugging Face, la primera vez que la memoria lo necesita. Después funciona sin conexión.",
        },
        {
          q: "¿Puede detener todos los comandos peligrosos?",
          a: "No. Es un cinturón de seguridad, no un candado. No detecta texto literal canalizado a una shell, comandos armados con variables en tiempo de ejecución ni archivos de script. Si necesitas una frontera dura, corre el agente en un contenedor o una VM, o con credenciales que no puedan hacer el daño.",
        },
        {
          q: "¿Cómo agrego mis propias reglas?",
          a: "Ejecuta recallsafe rules edit para abrir ~/.recallsafe/rules.yaml. Cada regla es una expresión regular más el mensaje que el agente muestra cuando coincide.",
        },
        {
          q: "¿En qué se diferencia de los permisos y el sandbox de Claude Code?",
          a: "Resuelven problemas relacionados y puedes usarlos juntos. Un sandbox limita a qué puede acceder un proceso a nivel de sistema operativo. RecallSafe lee el texto del comando antes de que se ejecute y le explica a Claude Code por qué lo bloqueó, para que el agente elija una alternativa más segura.",
        },
        {
          q: "¿Hace más lento a mi agente?",
          a: "La revisión en sí toma bastante menos de un milisegundo (mediana de 0,09 ms en el benchmark en proceso). Cada llamada al hook además paga el arranque del proceso de Node, que no se ha medido de punta a punta.",
        },
        {
          q: "¿Es gratis?",
          a: "Sí. RecallSafe es gratuito y de código abierto, con licencia MIT.",
        },
      ],
    },
    footer: {
      tagline: "Guardarraíles y memoria para agentes de código con IA, todo en local.",
      issues: "Reportar un bug o proponer una regla",
      contributing: "Contribuir",
      license: "Licencia MIT",
    },
  },
  fr: {
    htmlLang: "fr",
    title: "RecallSafe : bloquez les commandes risquées de votre agent IA",
    description:
      "Garde-fous open source pour agents IA : bloque les commandes Bash destructrices via des règles locales, avec une mémoire locale pour tout agent. Sans cloud.",
    skip: "Aller au contenu",
    nav: { github: "GitHub", npm: "npm", language: "Langue" },
    ogLocale: "fr_FR",
    changelog: {
      nav: "Changelog",
      title: "Journal des modifications",
      lead: "Ce qui a changé dans chaque version de RecallSafe.",
      note: "Les notes de version sont rédigées en anglais.",
      metaTitle: "Changelog RecallSafe : les changements de chaque version",
      metaDescription:
        "Notes de chaque version de RecallSafe : nouvelles règles, correctifs et agents pris en charge.",
      latest: "Dernière version",
      viewOnNpm: "Voir sur npm",
      sections: { Added: "Ajouté", Changed: "Modifié", Fixed: "Corrigé", Removed: "Supprimé", Security: "Sécurité" },
    },
    hero: {
      h1: "RecallSafe arrête votre agent de code avant qu'il ne casse quelque chose.",
      sub: "Chaque commande Bash que votre agent veut exécuter, dans Claude Code, Cursor, opencode ou Gemini CLI, est d'abord vérifiée par rapport à vos règles locales. Les commandes destructrices sont bloquées, avec la raison. Rien ne quitte votre machine.",
      installLabel: "Installer",
      copy: "Copier",
      copied: "Copié",
      repo: "Voir sur GitHub",
    },
    demo: {
      caption: "Voici le vrai moteur de garde-fous, exécuté dans votre navigateur. Essayez une commande.",
      chipsLabel: "Commandes à essayer",
      inputLabel: "Commande à vérifier",
      placeholder: "saisissez une commande",
      run: "Vérifier",
      blocked: "Bloquée",
      notRun: "exit 2 : la commande n'a pas été exécutée",
      passed: "Autorisée",
      passedNote: "aucune règle ne correspond, l'agent l'exécute",
      reduced: "Exemple déjà terminé affiché, car votre système demande moins d'animations.",
    },
    catches: {
      h2: "Ce qui est bloqué",
      lead: "49 règles réparties en une douzaine de catégories. Une bonne couverture du quotidien, pas un moteur de politiques d'entreprise.",
      groups: [
        {
          name: "Git",
          items:
            "`git push --force`, ainsi que les refspecs `+main` et `:main`, vers main, master, develop ou release. `git reset --hard`. `git clean -fd`.",
        },
        {
          name: "Fichiers et disques",
          items:
            "`rm -rf` sur un chemin racine. `find` avec `-delete` ou `-exec rm` sur `/` ou `~`. `dd`, `mkfs`, `parted` sur un périphérique brut. `chmod 777`. Suppression de `.ssh`, `.aws` ou `.kube`.",
        },
        {
          name: "Infrastructure",
          items:
            "Écritures `kubectl`. Écritures Docker Swarm. `terraform destroy` et `apply -destroy`, y compris avec `tofu`. `helm uninstall`. `docker system prune`.",
        },
        {
          name: "Données",
          items:
            "`DROP TABLE` et `DROP DATABASE`. `redis-cli FLUSHALL`. `mongosh` supprimant une base. `mongorestore --drop`.",
        },
        {
          name: "Cloud",
          items:
            "`aws s3 rm --recursive`. `aws ec2 terminate-instances`. `gcloud` et `az` supprimant des instances, des groupes ou des VM.",
        },
        {
          name: "Shells et chaîne d'approvisionnement",
          items:
            "`curl`, `wget` ou `base64` redirigés vers un shell. `kill -9` sur des processus critiques. `systemctl stop` sur des services critiques. `npm unpublish`, `cargo yank`.",
        },
      ],
      proof: [
        { big: "59 sur 59", small: "commandes destructrices bloquées dans le benchmark" },
        { big: "0 sur 53", small: "commandes sûres bloquées par erreur" },
        { big: "600+", small: "tests automatisés, tentatives de contournement comprises" },
      ],
    },
    how: {
      h2: "Comment il décide",
      steps: [
        {
          title: "Votre agent demande à exécuter une commande",
          text: "Un hook (PreToolUse dans Claude Code, beforeShellExecution dans Cursor, un plugin dans opencode, BeforeTool dans Gemini CLI) transmet la commande à RecallSafe avant toute exécution.",
        },
        {
          title: "RecallSafe la lit comme le ferait un shell",
          text: "Un tokenizer, et non une simple regex, comprend les guillemets, commentaires, heredocs, `$(...)`, backticks, `eval`, `bash -c` et `ssh host '...'`, jusqu'à 8 niveaux de profondeur. Ainsi `echo \"rm -rf /\"` passe, et `rm${IFS}-rf${IFS}/` non.",
        },
        {
          title: "Les règles locales tranchent",
          text: "Si une règle correspond, le hook la bloque et l'agent affiche la raison au lieu d'exécuter la commande. Tout le reste passe sans modification.",
        },
      ],
      rulesH3: "Les règles sont un fichier que vous pouvez modifier",
      rulesText:
        "Les règles vivent dans un fichier YAML sur votre machine. Ajoutez ce dont votre infrastructure a besoin, comme un namespace protégé ou le nom d'un stack de production.",
      rulesFile: "~/.recallsafe/rules.yaml",
    },
    extras: {
      h2: "Également inclus",
      memoryH3: "Mémoire entre les sessions",
      memoryText:
        "À la fin d'une session, RecallSafe vectorise ce sur quoi vous avez travaillé avec un modèle ONNX local et l'enregistre dans un fichier. La prochaine fois que vous ouvrez Claude Code dans ce dossier, il vous rappelle le contexte pertinent. Cursor, opencode et tout autre agent MCP peuvent chercher et enregistrer dans la même mémoire via recallsafe mcp.",
      memoryFile: "~/.recallsafe/memory.jsonl",
      quotaH3: "Quota et rythme (Claude Code)",
      quotaText:
        "Il additionne les tokens du transcript de chaque session dans un historique local et compare le rythme de cette semaine à votre propre moyenne. Sans compte, sans cloud.",
      quotaFile: "~/.recallsafe/quota.jsonl",
    },
    limits: {
      h2: "Une ceinture de sécurité, pas un cadenas",
      lead: "RecallSafe attrape les dégâts accidentels. C'est une couche heuristique, pas un sandbox, et il le dit clairement.",
      items: [
        "Le texte littéral redirigé vers un shell, comme `echo 'rm -rf /' | sh`, n'est pas détecté.",
        "Une commande construite avec des variables à l'exécution, comme `x=rm; $x -rf /`, n'est pas détectée.",
        "L'exécution d'un fichier de script n'est pas inspectée, seulement la ligne de commande.",
        "Les règles cloud et bases de données couvrent les invocations les plus courantes, pas toutes.",
      ],
      closing:
        "Si vous avez besoin d'une frontière stricte, exécutez l'agent dans un conteneur ou une VM, ou avec des identifiants incapables de causer le dégât dès le départ.",
    },
    install: {
      h2: "Démarrez en deux minutes",
      steps: [
        {
          title: "Installez-le globalement",
          text: "Globalement, pas via npx : le hook doit trouver recallsafe dans votre PATH habituel.",
          code: "npm install -g recallsafe",
        },
        {
          title: "Enregistrez les hooks",
          text: "Il fusionne quatre hooks dans votre configuration de Claude Code sans toucher à ceux que vous avez déjà. Vous utilisez Cursor, opencode ou Gemini CLI ? Ajoutez --agent cursor, --agent opencode ou --agent gemini.",
          code: "recallsafe init",
        },
        {
          title: "Ouvrez une nouvelle session de votre agent et essayez",
          text: "Demandez-lui d'exécuter `terraform destroy`. Sans danger, même si Terraform n'est pas installé.",
        },
      ],
      note: "Garde-fous : Claude Code, plus Cursor, opencode et Gemini CLI en bêta. Mémoire : Claude Code, plus tout agent MCP en bêta. Quota : Claude Code. Nécessite Node 22.12 ou supérieur.",
    },
    faq: {
      h2: "Questions fréquentes",
      items: [
        {
          q: "Qu'est-ce que RecallSafe ?",
          a: "RecallSafe est un outil en ligne de commande open source pour les agents de code IA. Il vérifie chaque commande Bash que votre agent veut exécuter selon des règles locales et bloque les commandes destructrices, se souvient de ce sur quoi vous avez travaillé d'une session à l'autre et tient un historique local de votre consommation de tokens. Il fonctionne sur votre propre machine.",
        },
        {
          q: "Fonctionne-t-il avec Cursor, opencode, Gemini CLI ou d'autres agents de code ?",
          a: "Les garde-fous, oui, en bêta : exécutez recallsafe init --agent cursor, --agent opencode ou --agent gemini, ou appelez recallsafe check depuis tout agent capable d'exécuter une commande avant une commande shell. La mémoire fonctionne avec tout agent MCP via recallsafe mcp (bêta). Le suivi du quota reste réservé à Claude Code, car il lit ses transcripts de session.",
        },
        {
          q: "RecallSafe envoie-t-il mes commandes ou mon code quelque part ?",
          a: "Non. Les règles, la mémoire et l'historique de quota sont de simples fichiers dans ~/.recallsafe/. La seule requête réseau est le téléchargement unique du modèle d'embeddings Xenova/all-MiniLM-L6-v2 depuis Hugging Face, la première fois que la mémoire en a besoin. Ensuite, il fonctionne hors ligne.",
        },
        {
          q: "Peut-il bloquer toutes les commandes dangereuses ?",
          a: "Non. C'est une ceinture de sécurité, pas un cadenas. Il ne détecte ni le texte littéral redirigé vers un shell, ni les commandes construites avec des variables à l'exécution, ni les fichiers de script. Si vous avez besoin d'une frontière stricte, exécutez l'agent dans un conteneur ou une VM, ou avec des identifiants incapables de causer le dégât.",
        },
        {
          q: "Comment ajouter mes propres règles ?",
          a: "Exécutez recallsafe rules edit pour ouvrir ~/.recallsafe/rules.yaml. Chaque règle est une expression régulière accompagnée du message que l'agent affiche lorsqu'elle correspond.",
        },
        {
          q: "En quoi diffère-t-il des permissions et du sandbox de Claude Code ?",
          a: "Ils répondent à des problèmes voisins et peuvent s'utiliser ensemble. Un sandbox limite ce qu'un processus peut atteindre au niveau du système d'exploitation. RecallSafe lit le texte de la commande avant son exécution et explique à Claude Code pourquoi elle a été bloquée, afin que l'agent choisisse une alternative plus sûre.",
        },
        {
          q: "Ralentit-il mon agent ?",
          a: "La vérification elle-même prend bien moins d'une milliseconde (médiane de 0,09 ms dans le benchmark en processus). Chaque appel de hook paie aussi le démarrage du processus Node, qui n'a pas été mesuré de bout en bout.",
        },
        {
          q: "Est-il gratuit ?",
          a: "Oui. RecallSafe est gratuit et open source, sous licence MIT.",
        },
      ],
    },
    footer: {
      tagline: "Garde-fous et mémoire pour agents de code IA, le tout en local.",
      issues: "Signaler un bug ou proposer une règle",
      contributing: "Contribuer",
      license: "Licence MIT",
    },
  },
};
