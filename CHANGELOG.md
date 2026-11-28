# Changelog

## Unreleased

- `/nobackend` Claude Code skill (`skills/nobackend`, installed with `npm run install-skill`) that runs the demo-mode CLI.
- `demo-mode status`: read-only JSON summary of the project (framework, dev command, config, routes, safety decision).

## 0.1.0

- `init`, `run`, `start`, `add`, `record`, `list`, `validate` commands.
- File-drop samples (`demo/GET/books.json` → `GET /api/books`) and `routes` files.
- Scenarios, delay, headers, `bodyFile`, `{{params.x}}` / `{{query.x}}` substitution, hot reload.
- `/__demo` page with registered routes and recent requests.
- Safety rules: never starts with `NODE_ENV=production`, never overrides a real API address without `--force`.
- Recording mode that drops `Authorization`, `Cookie`, `Set-Cookie` and `*token*` / `*key*` / `*secret*` headers.
