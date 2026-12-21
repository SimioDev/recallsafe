# RecallSafe

<p align="center">
  <img src="assets/logo.png" alt="RecallSafe" width="200">
</p>

🌐 [Read in English](README.md) | 🌍 [Sitio web](https://simiodev.github.io/recallsafe/es/) | 📝 [Changelog](CHANGELOG.md)

Guardarraíles de Bash, memoria semántica y seguimiento de cuota para Claude Code, todo corriendo como archivos locales en tu propia máquina. Los guardarraíles también funcionan con Cursor y opencode, y la memoria con cualquier agente que hable MCP (beta). Una instalación, cero servicios externos: sin cuenta en la nube, sin vault, sin servidor que mantener, y nada que deje de funcionar el día que un proveedor decida cobrarlo.

## Qué hace

RecallSafe se apoya en tres pilares:

1. **Guardarraíles de Bash configurables.** Antes de que tu agente de código ejecute un comando Bash, RecallSafe lo revisa contra un conjunto de 49 reglas en una docena de categorías. Si matchea, bloquea el comando con un mensaje explicando por qué; todo lo demás pasa sin tocarlo. Las reglas viven en un archivo YAML editable a mano, así que agregas lo que tu propia infra necesite.
   - `kubectl`/escrituras en Docker Swarm, `git push --force` (también refspecs `+main` y `:main`) a main/master/develop/release, `git reset --hard`, `git clean -fd`, `rm -rf` sobre un path raíz, `find` con `-delete`/`-exec rm` sobre `/` o `~`, `curl`/`wget`/`base64` canalizados a una shell
   - Filesystem/disco (`dd`/`mkfs`/`parted`/`sgdisk` sobre un dispositivo crudo), permisos (`chmod 777`, `chmod`/`chown` recursivo sobre un path raíz del sistema), destrucción de credenciales (`.ssh`/`.aws`/`.kube`/`.gnupg`/`.docker`)
   - Matar procesos (`kill -9`/`pkill`/`killall` sobre algo crítico), gestión de servicios (`systemctl`/`service` stop sobre un servicio crítico)
   - Docker plano + Helm (`docker system/volume prune`, `docker rm -f`/`rmi -f` sobre todo, `helm uninstall`), despublicar en registros de paquetes (`npm unpublish`/`cargo yank`/`gem yank`/`nuget delete`)
   - CLIs de bases de datos (`redis-cli FLUSHALL`/`FLUSHDB`, `mongosh`/`mongo --eval` tirando una BD/colección, `mongorestore --drop`, `mysqladmin drop`), SQL crudo `DROP TABLE/DATABASE`, `terraform destroy`/`apply -destroy` (y `tofu`)
   - CLI básico de nube (`aws s3 rm --recursive`/`rb --force`, `aws ec2 terminate-instances`, `aws rds delete-db-instance`, `gcloud compute/sql instances delete`, `az vm delete`, `az group delete`)

   Es cobertura sólida del día a día en categorías reales, no un motor de políticas enterprise de 100+ categorías; ver "Lo que los guardarraíles NO son" más abajo para los límites honestos. Claude Code no trae hoy una lista predefinida de comandos bloqueados; RecallSafe la agrega, y la combina con la memoria y el seguimiento de cuota de abajo en un solo paquete liviano.
2. **Memoria semántica entre sesiones.** Cuando una sesión termina, RecallSafe genera un embedding de en qué trabajaste realmente (local, con un modelo ONNX) y lo guarda como una línea de JSON en `~/.recallsafe/memory.jsonl`. Cuando arranca una sesión nueva en el mismo directorio de trabajo, busca en ese historial por similitud de embedding e imprime de vuelta el contexto pasado más relevante. La memoria nativa de Claude Code guarda notas que escribe sobre correcciones y preferencias; la memoria de RecallSafe es otra cosa: recall semántico real sobre el contenido de sesiones pasadas, no una lista corrida de preferencias declaradas. Usa una, la otra, o las dos; no entran en conflicto.
3. **Conciencia de cuota/costo, con una señal de ritmo que Claude Code no te puede dar.** En `SessionEnd`, RecallSafe lee el archivo de transcript de la propia sesión, suma el uso de tokens, y agrega los totales a `~/.recallsafe/quota.jsonl`. `recallsafe status` reporta totales de hoy/semana (UTC), y una vez que hay al menos una semana completa de historial previo, una línea de ritmo comparando la tasa diaria de esta semana contra tu propio promedio. El `/usage` nativo de Claude Code es en tiempo real y está atado a tu límite de plan; RecallSafe agrega un historial local persistente en su lugar. Ver [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (en inglés) para la salvedad sobre la fuente de datos.

Todo son archivos locales bajo `~/.recallsafe/` más un paso de registro de hooks en la configuración de tu agente (`~/.claude/settings.json`, `~/.cursor/hooks.json` o un archivo de plugin de opencode). Sin vault, sin orquestación multiagente, sin cuenta en la nube, y nada que llame a casa.

## Instalación rápida

**Instálalo global primero. Este paso es obligatorio, no opcional:**

```bash
npm install -g recallsafe
```

`npx recallsafe init` solo **no** alcanza y no debe tratarse como instalación completa: el shim de PATH de `npx` solo existe durante el proceso `npx` en sí. Una vez que `init` termina y `npx` sale, las invocaciones de hook posteriores de Claude Code corren bajo el PATH normal de la shell, donde un `recallsafe` instalado solo vía un `npx` transitorio no se encuentra (el hook no hace nada en silencio, para siempre; ver el chequeo de PATH de `init` abajo). Instálalo global (o el equivalente de tu gestor de paquetes, ej. una versión fijada como devDependency de proyecto más un shim en el PATH), y después corre:

```bash
recallsafe init
```

Esto mezcla cuatro hooks (`SessionStart`, `PreToolUse`/Bash, `PostToolUse`, `SessionEnd`) en tu `~/.claude/settings.json`, sin tocar ningún hook o `statusLine` que ya tengas configurado. Es idempotente: correrlo de nuevo nunca duplica una entrada que ya agregó.

```bash
recallsafe status       # cantidad de memoria + entrada más reciente, cuota de hoy/semana, cantidad de reglas de guardarraíles
recallsafe rules edit   # abre ~/.recallsafe/rules.yaml en $EDITOR (o imprime su path si $EDITOR no está seteado)
recallsafe --help       # lista de comandos
```

`recallsafe hook <name>` también existe, pero es interno: Claude Code lo invoca él mismo después de `init`, no es algo que corras a mano.

`recallsafe init` chequea, después de mezclar los hooks, si `recallsafe` realmente resuelve en tu PATH real (vía `which recallsafe`) e imprime una advertencia fuerte, sin fallar el comando, si no va a ser resoluble para futuras invocaciones de hook, apuntándote de vuelta al paso de instalación global de arriba.

## Usa los guardarraíles con otros agentes (beta)

El motor de guardarraíles no depende de Claude Code. El registro de cuota sí; la memoria está disponible para otros agentes vía MCP (sección siguiente).

```bash
recallsafe init --agent cursor     # registra un hook beforeShellExecution en ~/.cursor/hooks.json
recallsafe init --agent opencode   # escribe un plugin en ~/.config/opencode/plugins/recallsafe.ts
recallsafe init --agent gemini     # registra un hook BeforeTool en ~/.gemini/settings.json
```

Cualquier otro agente que pueda ejecutar un comando antes de correr un comando de shell puede llamar a `recallsafe check` directamente: lee el comando por stdin y sale con código 2 y el motivo por stderr cuando una regla coincide (`--format cursor`, `--format claude` y `--format gemini` leen el JSON de cada agente).

Estos adaptadores siguen el contrato de hooks documentado de cada herramienta y están cubiertos por tests que simulan cómo los llama el agente. El adaptador de opencode se verificó dentro de la app real (opencode 2.6.6 bloqueó `terraform destroy` y dejó pasar un comando inocuo). Aún no se han verificado dentro de las apps reales de Cursor y Gemini CLI, así que tómalos como beta y [cuéntanos qué ves](https://github.com/SimioDev/recallsafe/issues).

## Usa la memoria desde cualquier agente con MCP (beta)

`recallsafe mcp` ejecuta un servidor de memoria local por el transporte stdio de MCP, así cualquier agente que hable MCP (Cursor, opencode, Claude Code, Gemini CLI y otros) puede leer y escribir el mismo `~/.recallsafe/memory.jsonl`. Expone tres herramientas: `recall_memory` (busca por significado, limitada al proyecto actual salvo que pidas todos), `save_memory` y `recent_memory`. Nada sale de tu máquina.

```bash
claude mcp add recallsafe -- recallsafe mcp                      # Claude Code
```

```json
{ "mcpServers": { "recallsafe": { "command": "recallsafe", "args": ["mcp"] } } }
```

El JSON de arriba va en `~/.cursor/mcp.json` para Cursor. En opencode, agrega `"mcp": { "servers": { "recallsafe": { "type": "local", "command": ["recallsafe", "mcp"] } } }` a `opencode.jsonc`. Fuera de Claude Code todavía nada guarda notas automáticamente: el agente llama a `save_memory` cuando decide que algo vale la pena, así que ayuda pedírselo en las instrucciones de tu agente.

## Verlo bloquear algo

Arranca una sesión nueva de Claude Code (los hooks solo aplican de ahí en adelante) en cualquier directorio, y pídele que corra un comando destructivo, por ejemplo `terraform destroy` (inofensivo probarlo aunque no tengas `terraform` instalado). Vas a ver algo como:

```
$ terraform destroy
terraform destroy blocked: this can tear down live infrastructure. Run
terraform plan -destroy first and confirm explicitly.
```

El comando nunca corre. Claude Code ve el mensaje de bloqueo y puede explicarlo o probar otro enfoque. Edita `~/.recallsafe/rules.yaml` (o corre `recallsafe rules edit`) para agregar tus propias reglas, con la misma forma `pattern`/`message`.

## Cómo funciona

En cada comando Bash que Claude Code está por correr, un hook `PreToolUse` lo chequea contra las reglas de `~/.recallsafe/rules.yaml` y bloquea si matchea. En `SessionStart`, un hook genera un embedding del directorio de trabajo actual e imprime de vuelta los resúmenes de sesiones pasadas más relevantes para ese directorio. En `SessionEnd`, un hook finaliza la entrada de memoria de esta sesión y registra su uso de tokens para `recallsafe status`.

El matching de guardarraíles maneja comillas, comentarios, heredocs y ejecución anidada (`$(...)`, backticks, `eval`, `bash -c`, `ssh host '...'`, etc.) así que un comando destructivo escondido dentro de otro comando igual se detecta, hasta 8 niveles de anidamiento. Es una capa heurística, no un sandbox: ver "Lo que los guardarraíles NO son" abajo para los límites honestos, y [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (en inglés) para los internals completos (diagramas de secuencia, reglas exactas de masking, cada gap conocido).

#### Lo que los guardarraíles NO son

Los guardarraíles de Bash son una capa heurística de mejor esfuerzo pensada para atajar comandos destructivos *accidentales* tipeados por un agente de IA o un humano descuidado. **No son** un sandbox, **no son** un parser completo de shell, y **no son** una frontera de seguridad contra un actor deliberadamente adversarial que controla el texto del comando. Cualquiera que quiera pasar un comando destructivo por encima de un filtro de regex, puede.

Gaps conocidos y aceptados (lista completa en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)): texto literal canalizado a una shell (`echo 'rm -rf /' | sh`; las descargas y el base64 hacia una shell sí se bloquean, y los heredocs que alimentan una shell se inspeccionan), armado de argumentos vía `xargs`, correr un archivo de script externo, indirección de variables (`x=rm; $x -rf /`), formas por pipe/dinámicas de `mongosh`/`redis-cli`, release tracks y invocaciones dirigidas por config de CLIs de nube, y recursión más allá de 8 niveles. Si necesitas una frontera dura, corre el agente en un contenedor, VM, o con credenciales que no puedan hacer el daño de entrada. Trata los guardarraíles de RecallSafe como cinturón de seguridad, no como candado.

## Requisitos

- **Node.js `>=22.12.0`** (fijado en `engines.node` de `package.json`).
- **Sin cuenta, sin servicio en la nube.** Todo el almacenamiento son archivos locales. La *primera* vez que hacen falta embeddings, `@huggingface/transformers` descarga una vez el modelo `Xenova/all-MiniLM-L6-v2` por red; después queda cacheado y corre totalmente offline. Si esa descarga falla o da timeout, las llamadas de embedding resuelven a `null` en vez de colgarse o crashear: la búsqueda de memoria cae entonces a orden por recencia en vez de similitud.
- **Qué se escribe y dónde:**
  - `~/.claude/settings.json`: cuatro entradas de hook mezcladas por `recallsafe init` (hooks existentes y `statusLine` quedan intactos).
  - `~/.cursor/hooks.json`: una entrada `beforeShellExecution`, solo si ejecutas `recallsafe init --agent cursor` (los hooks existentes quedan intactos).
  - `~/.config/opencode/plugins/recallsafe.ts`: el plugin de guardarraíles, solo si ejecutas `recallsafe init --agent opencode`.
  - `~/.gemini/settings.json`: una entrada `BeforeTool`, solo si ejecutas `recallsafe init --agent gemini` (la configuración y los hooks existentes no se tocan).
  - `~/.recallsafe/rules.yaml`: reglas de guardarraíles.
  - `~/.recallsafe/memory.jsonl`: entradas de memoria semántica.
  - `~/.recallsafe/quota.jsonl`: entradas de uso de tokens.
  - `~/.recallsafe/buffers/<session_id>.log`: buffer de scratch de las acciones de la sesión actual, borrado una vez que se pliega en `memory.jsonl` al terminar la sesión.

## Archivos de configuración

| Archivo | Propósito | Notas |
|---|---|---|
| `~/.recallsafe/rules.yaml` | Reglas de guardarraíles (pares `pattern` + `message`) | YAML real vía `js-yaml`, creado con un comentario de cabecera en el primer `init`, pensado para editarse a mano: ábrelo con `recallsafe rules edit`. Los comentarios se preservan como esperarías de un YAML normal. |
| `~/.recallsafe/memory.jsonl` | Un objeto JSON por línea: `{ timestamp, cwd, text, embedding }` | Se agrega al terminar la sesión; lo leen de vuelta `SessionStart` y `recallsafe status`. |
| `~/.recallsafe/quota.jsonl` | Un objeto JSON por línea: `{ timestamp, input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens }` | Lo lee de vuelta `recallsafe status`, agrupado por día/semana UTC. |

Ejemplo de entrada en `rules.yaml`:

```yaml
# Reglas de guardarraíles de RecallSafe. Edita libremente, agrega comentarios, ver README
- pattern: \bterraform\s+destroy\b
  message: >-
    terraform destroy blocked: this can tear down live infrastructure. Run
    terraform plan -destroy first and confirm explicitly.
```

(El campo `message` queda en el idioma en que lo escribas; el ejemplo de arriba está en inglés solo porque así vienen las reglas por defecto.)

## Benchmarks

Del `benchmarks/report.json` committeado (generado `2026-12-12T22:36:47.280Z`):

- **Overhead del hook**, 1000 iteraciones: mediana **0.0657 ms**, p95 **0.1424 ms** (redondeado a 4 decimales para mostrar; `report.json` guarda los valores crudos medidos).
  > Esto mide **solo el overhead de llamada a función en el mismo proceso** (llamar al handler directamente, en el mismo proceso). **No** mide la latencia real de spawn de subproceso que paga una invocación real de hook de Claude Code por llamada; no lo leas como latencia end-to-end del hook.
- **Cobertura de guardarraíles**: 59 muestras destructivas, 53 muestras seguras, 112 en total, ampliado desde el original 15/15/30 para también ejercitar cada categoría de regla agregada desde entonces (filesystem/disco, permisos, destrucción de credenciales, matar procesos, gestión de servicios, publicar/despublicar en registros de paquetes, Docker plano + Helm, CLIs de bases de datos, CLI de nube, seguridad de git ampliada), cada una con algunas muestras destructivas y algunas muestras benignas parecidas (ejercitando las propias exenciones de la regla, ej. `--dry-run`, un único target nombrado en vez de "todos los contenedores/imágenes", `--final-db-snapshot-identifier`). **59/59** comandos destructivos bloqueados, **0** falsos positivos en las muestras seguras.

Reprodúcelo con `npm run bench`.

## Desarrollo

```bash
npm test   # compila y después corre toda la suite de vitest
```

## ¿Encontraste un bug o tienes una idea?

Abre un [issue](https://github.com/SimioDev/recallsafe/issues): un comando que debería haberse bloqueado y no lo hizo, un falso positivo, o una categoría de regla que necesitas. Ver [CONTRIBUTING.md](CONTRIBUTING.md) (en inglés) para mandar un pull request.
