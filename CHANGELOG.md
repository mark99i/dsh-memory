# Changelog

Notable changes to **Long-term and active memory** (`dsh-memory`). Versions follow Semantic Versioning.

## [1.3.0] — 2026-12-23

### Added

- Per-session **Memory** switch in the model/reasoning menu and the
  `/memory on|off|toggle` command, on by default (`Config.defaultEnabled`).
  When off, all seven tools leave the model request and both runtime-context
  blocks are withdrawn.
- `memoryTools` session projection pinning the choice from stock
  `command/run` events; subagent sessions inherit the root pin and hide the
  switch.
- Client module (`client.js`), projection (`projection.js`), and declared
  `zod` / `@deepseek-ai/schemastery` dependencies.
- Test suite expanded to 47 tests.

### Changed

- `index.js` is now async and wires the projection, `/memory` command, tool
  restrictions, agent events, and runtime-context withdrawal.
- README, DETAIL, locale descriptions, and specification document the switch.

## [1.2.0] — 2026-12-23

### Added

- `memory_search`: literal, case-insensitive, per-line search across memory
  entries, grouped by entry; active memory is not searched. `limit` caps
  returned matching lines (default 20); `totalMatches` and `truncated` report
  the full match count.
- Test suite expanded to 43 tests.

### Changed

- Tool descriptions, metadata, README, DETAIL, and specification updated from
  six to seven tools; the plugin description now mentions search.

## [1.1.0] — 2026-12-17

### Added

- Optional `append: boolean` on `memory_edit` and `active_memory_edit`:
  appends content as new lines, inserts a newline before content when the
  existing text does not end with one, creates a missing target, and reports
  `appended: {lines, newlineInserted, totalLines}`.
- `append: true` cannot be combined with `replaceLines`; in `memory_edit` it
  also cannot be combined with `new_name`; empty append content is rejected.

### Changed

- Tool descriptions state that `replaceLines` replaces exactly the selected
  lines and never inserts, and document the append mode and newline rule.
- Test suite expanded to 41 tests.

## [1.0.0] — 2026-12-17

### Added

- Active memory delivered as runtime context, frozen per run and read again on
  the next run.
- Six tools: `memory_list`, `memory_read`, `memory_edit`, `memory_delete`,
  `active_memory_read`, and `active_memory_edit`.
- Markdown memory entries stored in `.memory/`, with atomic serialized writes
  and `replaceLines` line-shift reporting.
- Bilingual plugin metadata and documentation (English and Russian).
- 37 automated tests and a GitHub Actions CI workflow.
- MIT license; concept attribution to the Agora client.

### Design

- No separate system-prompt section: usage guidance lives in tool and
  parameter descriptions.
- Agent-facing tool descriptions do not reveal storage paths.
- Plugin title: **Long-term and active memory**.
- Independent implementation of the Agora memory concept; no Agora code is
  included.
