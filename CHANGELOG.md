# Changelog

Notable changes to **Long-term and active memory** (`dsh-memory`). Versions follow Semantic Versioning.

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
