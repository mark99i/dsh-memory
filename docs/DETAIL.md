# Long-term and active memory — implementation details

Below, a run means one open turn of a session: the user request together with
all its tool calls and model steps.

The memory concept is based on the Agora client:
[newo-ether/Agora](https://github.com/newo-ether/Agora). This plugin is an
independent implementation of the same concept and does not include Agora code.

## Components

- **`index.js`** — plugin entry. Resolves the workspace per session through
  `ctx.workingDirectory`, caches one `MemoryStore` per workspace, registers the
  two runtime-context contributions and the seven tools, registers the
  `memoryTools` projection and `/memory` command, and restricts the tools per
  agent when the switch is off. Tool/context registrations use `ctx.effect`;
  the returned async disposer tears down events, command, restrictions, and
  projection.
- **`store.js`** — `MemoryStore`, the only owner of `.memory/`. It normalizes
  memory entry names, resolves paths inside the directory, filters and sorts
  memory entries, reads line ranges, applies `replaceLines`, appends content,
  writes atomically, and serializes mutations with a per-store promise mutex. It
  also rejects a non-directory `.memory` entry (including a symlink) and
  non-regular memory entry files.
- **`context.js`** — `MemoryContext` and runtime-context block rendering. It
  captures `.active.md` and sorted memory entry names once per run and caches
  the snapshot by session and open turn.
- **`tools.js`** — `MemoryTools`, the seven tool definitions, and the model
  guidance carried by tool and parameter descriptions. Tool bodies validate and
  act only through `MemoryStore`; they never touch files directly.
- **`projection.js`** — pure `memoryTools` projection: folds stock `command/run`
  events from `/memory` into `{selection, flip}`, defaulting to on and keeping
  cached views referentially stable.
- **`client.js`** — browser module: the "Memory" switch in the
  `conversation.input.model.options` menu, hidden for subagent sessions and
  settled through `/memory on|off`.

## Runtime-context mapping

The plugin registers two `ctx.systemPrompt.context` contributions:

| Name | Order | Required | Content |
|---|---|---|---|
| `memory:active` | 130 | yes | `<active_memory>` block while the switch is on; empty string when off or no session |
| `memory:index` | 140 | yes | `<memory_index>` block while the switch is on; empty string when there are no memory entries or the switch is off |

Both use `interpolate: false`, so literal `{{...}}` in memory is never treated
as a prompt variable. DSH renders the contributions inside its standard
user-role `<system-reminder>` runtime-context snapshot and manages that record
as durable conversation state. DSH logs the snapshot after the run's claimed
user messages; when the contribution text changes, a newer snapshot replaces
the earlier one. The wrapper adds its own introduction and replacement wording.
DSH also retains the snapshot across history compaction and re-emits it when
the retained record is removed; the plugin writes no custom session events
(the `/memory` pin uses the stock `command/run`).

Freezing uses `ctx.agents.turnBoundaryOf(session)`. When a turn is open, the
first runtime-context assembly of that turn calls `MemoryContext.capture()`
and stores the snapshot; later assemblies in the same turn return it unchanged.
The next turn has a new turn number and captures again. Outside an open turn
the provider reads current state on each call. Capture failures (unreadable
directory or file) are logged and degrade to empty memory rather than failing
prompt assembly.

## Per-session switch

The projection is registered under key `memoryTools` (`stateVersion` 1). Its
state keeps `selection` and the latest `flip`; `stateSchema` and `viewSchema`
are zod schemas. The `view` returns `{enabled, pinned}`, defaulting to
`defaultEnabled` (the `Config` field, default `true`); explicit `/memory`
commands pin `selection` and survive restart, resume, and compaction. Events
inherited from a fork prefix (`seq < inheritedEventCount`) are ignored, so a
fork starts unpinned.

The `/memory` command accepts `on`, `off`, `toggle`, or empty for status; it is
registered through `ctx.inject(['commands'])` and its user-facing text is
localized. The stock command executor records `command/run` before invoking the
handler.

Effective availability is the agent's own pin, else its tree root's pin, else
`defaultEnabled`; `ctx.subagents.rootOf` supplies the root (a missing live root
falls back to the agent itself). When off:

- `syncAgent` calls `agent.ctx.tools.restrict({ deny })` with every name in
  `MEMORY_TOOL_NAMES` (adapted to `tools.getAll()` on 0.3.x or live
  `tools.definitions()` on older registries); `tools/change`, `agent/created`,
  `agent/disposed`, and an `agent/pre-step` healing check keep the restriction
  in sync. A re-entrancy latch prevents `restrict()`/dispose feedback loops.
- Both runtime-context providers return `''`, so neither memory block enters the
  snapshot.
- `client.js` hides the switch for subagent sessions; only the root's pin is
  inherited, while an explicit pin in a child still wins.

The model cannot flip the switch itself; only the user's model-menu switch or
`/memory` command writes the pin. Existing session history is untouched.

No system-prompt section is registered. Guidance for active memory and memory
entries — including reading before `replaceLines`, the active-memory heading
rule, and the confirmation reminders — lives in the tool and parameter
descriptions, next to the actions it governs.

## Tool outputs

| Tool | Canonical value | Text shown to the model |
|---|---|---|
| `memory_list` | `{type, files:[{name, modified}]}` | compact JSON of the value |
| `memory_search` | `{type, query, limit, totalMatches, truncated, entries:[{name, modified, matches:[{line, text}]}]}` | `memory search "<query>": <n> matching lines`, then matching entries with `N: text` lines, or `no matches in memory entries` |
| `memory_read` | `{name, modified, offset, totalLines, truncated, lines}` | `memory entry <name>, modified <iso>, lines <a>-<b> of <n>` plus `N: text` lines and a truncation hint |
| `memory_edit` | `{created, name, modified, linesReplaced?, appended?}` | `memory entry created|updated|appended: <name>` plus `withLines`/shift or `appended` details and the new total |
| `memory_delete` | `{deleted}` | `memory entry deleted: <name>` |
| `active_memory_read` | `{exists, modified?, offset, totalLines, truncated, lines}` | active-memory header plus `N: text` lines, or `active memory is empty (no .active.md file)` |
| `active_memory_edit` | `{created, modified, linesReplaced?, appended?}` | `active memory created|updated|appended` plus `withLines`/shift or `appended` details and the new total |

All values conform to the `output.schema` of their definition. Validation
failures throw `MemoryError`; the DSH tool pipeline surfaces them as
`isError: true` with the message text. Reads and listing are marked
concurrency-safe; mutations are exclusive.

## `replaceLines` semantics

Lines are 1-based and inclusive. `old.split('\n')` with the empty-text rule
(`""` is zero lines) defines the current lines; `content` is split the same
way, so empty `content` removes the selected lines. The new content is the
prefix, replacement, and suffix joined with `\n`. `linesReplaced` reports
`from`, `to`, `withLines`, `delta = newLines - oldLines`, and `totalLines`.
Bounds are checked against the current file; errors include the current line
count. `replaceLines` requires the target to exist; an explicitly blank string
is invalid, not treated as omitted. Without `replaceLines`, `content` replaces
the whole text, including empty content; this also applies when `new_name`
renames the memory entry in the same edit. `replaceLines` never inserts lines;
use `append` to add lines without replacing existing ones.

## Append semantics

`append: true` appends `content` after existing text. If the existing text is
non-empty and does not end with `\n`, one `\n` is inserted before `content`;
otherwise `content` follows directly. Empty existing text or a missing target
gets `content` as-is, and a missing target is created. No trailing newline is
added after `content`. Empty `content` is rejected. `append: true` cannot be
combined with `replaceLines`; in `memory_edit` it also cannot be combined with
`new_name`.

For an existing target the result carries
`appended: {lines, newlineInserted, totalLines}`. `lines` is the line count of
the appended content under the existing `splitLines` rule (`""` is zero lines),
`newlineInserted` records whether the separating newline was added, and
`totalLines` is the line count after the append. The rendered label is
`memory entry appended: <name>` or `active memory appended`; the suffix names
the appended line count, the newline-insertion fact when present, and the new
total.

## Search semantics

`memory_search` scans the lines of every regular visible memory entry for a
literal, case-insensitive substring; the query is trimmed and must be non-empty.
Active memory is not searched, and matching is not a regular expression.
Entries are visited in name order and lines in file order. `limit` caps the
returned matching lines (default 20); `totalMatches` counts every matching line
and `truncated = totalMatches > limit`. `entries` contains only entries with at
least one returned match; each carries `modified` and `{line, text}` matches.
Matching line text is returned untruncated.

The rendered header reports the query and total matching lines, adds
`(showing first <n>)` when truncated, and groups lines under
`<name> (modified <iso>):`. A truncated result ends with a hint to increase
`limit` or narrow the query.

## Concurrency and atomic writes

Every mutation acquires the store mutex, so two tool calls in one workspace
mutate one after the other. The write path is: ensure `.memory/`, create a
unique hidden `.tmp` file in the same directory, write UTF-8, `fsync`, close,
then `rename` over the target. Failures close and unlink the temporary file and
leave the target unchanged. There are no version checks or etags: the last
write wins.

For a rename, the new file is written atomically first and the old file is
unlinked after that. If the unlink fails, the new copy is removed on a
best-effort basis and the operation reports the error.

## Verification

`node --test test/*.test.mjs` runs 47 tests against a temporary workspace: name
and range validation, active-memory and memory entry CRUD, append/newline
semantics, literal search and limits, rename conflicts, listing filters and
sorting, truncation,
atomic-write failure behavior, serialized concurrent writes, symlinked-memory
and non-file-entry rejection, runtime-context freezing and withdrawal, the
`memoryTools` projection and command folding, per-session tool restriction and
root-pin inheritance, tool execution/rendering, argument validation,
registration rollback, workspace sharing and isolation, plugin lifecycle, and
imports limited to Node built-ins, local files, and declared dependencies. The
tests use a fake Cordis context.

The implementation targets the installed DSH 0.3.0-rc.4 APIs inspected through
`cordis_inspect` and package sources: `ctx.systemPrompt.context()`,
`ctx.tools.register()`, `ctx.agents.turnBoundaryOf()`, `ctx.agents.list()`,
`ctx.tools.restrict()`, `ctx.sessionProjections.register()`,
`ctx.commands.register()`, `ctx.workingDirectory.get()`, and
`ctx.subagents.rootOf()`. Live rendering inside a model request and the Plugins
detail page require enabling the plugin and opening a session; the unit suite
does not verify them.

The context orders `130` and `140` are fixed numbers chosen for gaps in the
current DSH ordering; `engines.dsh` is `*` per plugin guidance, so recheck those
placements against the ordering tables on a DSH upgrade. Memory is local to the
Host at the session's working-directory path; non-local execution hosts and
DSH's working-directory recovery ordering are documented limitations rather
than routed behavior.
