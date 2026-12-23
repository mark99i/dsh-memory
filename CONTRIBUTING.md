# Contributing

Issues and pull requests are welcome.

## Development

- Node.js 22 or newer. CI runs the suite on Node.js 22, 24, and 26; the current
  development environment uses Node.js 26.
- Runtime dependencies (`zod`, `@deepseek-ai/schemastery`) are declared; run
  `pnpm install --prod` once for a local link install.
- Run `node --test test/*.test.mjs` and check syntax with `node --check` for
  every module, including `projection.js` and `client.js`.
- Keep `README.md`, `README.ru.md`, `docs/DETAIL.md`, `docs/DETAIL.ru.md`,
  `locale/*.json`, and `package.json` in sync when behavior changes.
- Agent-facing tool and parameter descriptions are a contract: do not add
  storage paths, unrelated tool names, or outdated terminology.
- For a release, update `CHANGELOG.md` and the version, then add the release
  commit to `market/index.json` in a separate commit.
