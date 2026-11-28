# Contributing

Thanks for helping. The top rule of this project: **a first-time user must get a screen in three commands**. If a change makes that harder, it will probably not be merged.

## Setup

```
git clone <repo>
cd demo-mode
npm ci
npm run build
npm test
```

Node.js 20 or newer.

## Useful commands

| Command | What it does |
|---|---|
| `npm run build` | Build with tsup and write `schema.json` |
| `npm run typecheck` | TypeScript strict check |
| `npm test` | Unit and integration tests (vitest) |
| `npx playwright install chromium && npm run e2e` | Browser tests against `examples/vite-react-books` |

## Guidelines

- Keep dependencies minimal. A new dependency needs a reason in the README "Decisions" section.
- Safety rules live only in `src/safety.ts`. Every condition there has a unit test.
- Error messages say what is wrong, why, and how to fix it. Stack traces only with `--verbose`.
- Terminal messages and docs are in English. Update `README.md` and `README.ko.md` together.
- Must work on macOS, Linux and Windows (path separators, process signals).
- Add a line to `CHANGELOG.md` for user-visible changes.

## Pull requests

Describe the problem and how you checked the fix. Make sure `npm run build && npm test` passes.
