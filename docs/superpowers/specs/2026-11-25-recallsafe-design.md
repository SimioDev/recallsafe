# RecallSafe — Design Doc (v1)

## Intent y por qué

El autor del proyecto construyó a mano, para uso propio, un sistema que combina memoria/continuidad entre sesiones de Claude Code, conciencia de cuota/costo, y guardarraíles contra comandos destructivos (vault + hooks + herramientas propias + agentes especializados). Costó mucho tiempo de ingeniería armarlo, pero funciona de verdad — se demostró en vivo durante la sesión de diseño (inyección de contexto relevante sin pedirlo, bloqueo real de un comando destructivo, aviso de cuota).

Investigación de mercado del mismo día (25-nov-2026) confirmó: `claude-mem` (solo memoria, ~75K★ GitHub) y `claude-hud` (solo costo/cuota, ~20K★, #1 trending) cada uno resuelve UNA sola de esas piezas y ya tiene tracción masiva — prueba de demanda real. Ningún proyecto encontrado combina las 3 piezas en una sola instalación coherente. El guardarraíl de comandos destructivos, en cambio, es un nicho ya muy saturado (VibeGuard, GuardVibe, CodeGuard, vibesrails, xrails, Code Guardian, ThumbGate, safeword, Kuma, y más) si se vende como pieza aislada — por eso RecallSafe no compite ahí solo, compite en la combinación.

**RecallSafe = instalás una vez, y tu asistente de IA se acuerda de tu trabajo entre sesiones, te avisa antes de que te quedes sin cuota, y no te deja romper nada por accidente — sin que armes nada a mano.**

## Goals (v1)

1. **Memoria/continuidad entre sesiones**: persistir hechos/decisiones clave y recuperarlos automáticamente al iniciar una sesión nueva relacionada, sin depender de Obsidian ni de ninguna herramienta externa.
2. **Conciencia de cuota/costo**: trackear consumo de tokens por sesión/día/semana, avisar antes de agotar la ventana de cuota, mostrarlo en una vista simple (CLI/statusline).
3. **Guardarraíles configurables**: bloquear por defecto patrones de comandos destructivos comunes (force-push, `rm -rf /`, `kubectl delete/apply` sin confirmar, `docker service rm`, etc.), con reglas editables por el usuario — generalización de un guardarraíl propio ya probado, sin nada hardcodeado a infraestructura o clientes específicos.
4. **Cero fricción de instalación**: `npx recallsafe init` deja todo funcionando con defaults sensatos, sin servicios externos, sin cuenta, sin nube — todo en ficheros locales.
5. **README real y evidencia pública**: documentación completa (qué hace, cómo funciona, diagramas de flujo de las 3 piezas) + evidencia de rendimiento real (benchmarks propios: cuánto contexto ahorra, cuántos comandos destructivos bloqueó en pruebas, overhead real en tokens/latencia de los hooks) — no afirmaciones sin medir, mismo estándar de rigor aplicado en todo el proceso.

## Non-goals (v1)

- No reemplaza un vault/PKM completo (Obsidian y similares) — memoria liviana de sesión, no base de conocimiento general.
- No es orquestación multi-agente (nada tipo Workflows) — alcance de una sesión/un usuario.
- No es multi-herramienta en v1 — solo Claude Code (es donde los hooks necesarios existen y se pueden probar hoy); "que sirva para todas las IAs" queda como visión a futuro, no compromiso de v1.
- No es SaaS/nube — todo local, sin telemetría, sin cuentas.

## Anti-goals (fracaso aunque funcione técnicamente)

- Que instalarlo requiera configurar a mano docenas de reglas como el setup manual original — rompe la promesa de "5 minutos y listo".
- Que bloquee algo sin explicar por qué (debe avisar siempre el motivo, como ya hace el guardarraíl original en el que se inspira).
- Que termine siendo "otro guardarraíl más" perdido en un nicho saturado — siempre se vende y se entrega como las 3 piezas juntas, nunca fragmentado.
- Un README sin evidencia real (benchmarks inventados o sin medir) — mismo estándar de rigor aplicado hoy al comparar modelos.

## Constraints

- Se integra vía los hooks documentados de Claude Code (`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `SubagentStart/Stop`) — mecanismo ya verificado funcionando en vivo hoy mismo.
- Sin dependencia de ningún vault/PKM personal del autor — almacenamiento propio y autocontenido (`~/.recallsafe/`).
- Distribución vía npm (`npx recallsafe`), repo público bajo la cuenta de GitHub personal del autor — nunca una cuenta corporativa/de trabajo.

## Approaches (ya decidido en conversación)

| Opción | Ventaja | Por qué se descartó / eligió |
|---|---|---|
| **Node/TypeScript + `npx recallsafe`** (elegido) | Es el ecosistema donde ya viven `claude-mem`, `claude-hud`, `vibesrails` — la audiencia ya instala así | — |
| Reescribir sobre una herramienta CLI propia existente (Go) | Reusa código probado y rápido | Descartado: Go no es donde la gente busca este tipo de herramienta; habría que generalizar mucho código específico/interno |
| Plugin nativo de Claude Code únicamente | Instalación con `/plugin install`, igual que hizo Rootly | Descartado como única vía: ata el alcance 100% a Claude Code, cierra la puerta a extender a otros agentes de IA a futuro |

## Decisiones de "cómo" ya tomadas (mis llamadas, corregibles)

- **Ambición de v1**: pulido al máximo nivel de calidad dentro del mismo alcance (no se infla el alcance a "competir en serio con soporte largo plazo" — se busca lo llamativo vía ejecución cuidada: README que enganche, benchmarks reales medidos, diagramas claros, UX prolija — no vía prometer más cobertura/soporte de la que se puede sostener).
- **Memoria: semántica real, local, sin servicio externo.** Embeddings con un modelo chico que corre dentro del propio paquete Node (tipo `@xenova/transformers`, ONNX cuantizado) — se descarga una sola vez la primera corrida y después funciona 100% offline. Recupera por significado, no solo por carpeta/recencia — es la diferencia real frente a `claude-mem` en su versión simple. Sin Ollama aparte, sin cuenta, sin API externa.
- **Storage**: ficheros planos locales bajo `~/.recallsafe/` (log append-only + índice de embeddings local) — sin servidor, sin cuenta.
- **Cuota**: parsear la propia salida de uso/costo de Claude Code (misma técnica usada en herramientas personales previas de seguimiento de cuota), no pegarle a ninguna API privada.
- **Guardarraíles**: fichero de reglas editable (`~/.recallsafe/rules.yaml` o similar) con defaults sensatos pre-poblados (patrones destructivos comunes), overridable — generalización directa de un guardarraíl Bash propio ya probado en producción.
- **CLI mínimo v1**: `recallsafe init` (instala los hooks en `settings.json`), `recallsafe status` (memoria/cuota/guardarraíles de un vistazo), `recallsafe rules edit`.
- **README**: explicación en lenguaje simple de las 3 piezas, diagrama de flujo por pieza (cómo entra un prompt, qué hook se dispara, qué pasa), sección de benchmarks con metodología (igual de rigurosa que el benchmark de modelos de hoy: medido, no afirmado).

## Decisiones añadidas tras revisión builder-check (mis llamadas)

- **Alcance de guardarraíles v1: solo comandos Bash** (regex sobre el comando, igual que todos los ejemplos dados). Tool calls estructurados/MCP quedan fuera de v1 — es un diseño de reglas mucho más grande, se evalúa para v2 si hace falta.
- **Sin tocar `statusLine` del usuario en v1.** `settings.json` solo permite un `statusLine`, y pisar el que ya tenga configurado alguien rompería la promesa central de "nunca romper nada por accidente". v1 solo ofrece `recallsafe status` como comando de CLI aparte — no se integra al statusline existente.

## Qué queda para quien construya

- Mecánica exacta de registro/edición de hooks en `settings.json` (leer/mergear sin romper configuración existente del usuario).
- Implementación exacta del parseo de cuota (formato real de salida de Claude Code a día de hoy).
- Set de reglas de guardarraíles por defecto (lista inicial concreta, basada en los patrones ya probados hoy: kubectl/docker destructivos, force-push, `rm -rf`, etc.) y su cobertura de pruebas.
- Generación real de los diagramas de flujo del README (herramienta: Mermaid embebido en el README, o imágenes exportadas — decisión menor del builder).
- Metodología y ejecución real de los benchmarks de rendimiento para el README (overhead de los hooks en ms, cuántos comandos destructivos de una lista de prueba bloquea correctamente, tamaño real de la memoria inyectada).
- Elección de licencia (MIT es la convención en este nicho, a confirmar).
- Suite de tests inicial.
