# Security policy

## Reporting a vulnerability

Please report security issues privately through GitHub Security Advisories:

<https://github.com/mark99i/dsh-memory/security/advisories/new>

Do not open a public issue for vulnerabilities.

## Scope

The plugin stores memory as Markdown in the workspace and passes memory content
to the model as runtime context or tool output. Memory content is not sanitized;
prompt injection through memory is a documented limitation. See the safety
section of [README.md](README.md).
