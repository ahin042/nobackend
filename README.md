# demo-mode

See your app with sample API responses — no backend URL, no API key.

```
npm install -D demo-mode
npx demo-mode init
npx demo-mode run
```

`init` detects your framework and writes a config file plus a sample response. `run` starts a local server and your `dev` script, with your app's API address pointing at that server. You can also skip the install and start with `npx demo-mode init`.

[한국어 README](README.ko.md)

## Use it from Claude Code: `/nobackend`

Install the skill once, then type `/nobackend` in Claude Code inside your project.

```
git clone <this repo> && cd <this repo>
npm ci && npm run build
npm run install-skill            # installs to ~/.claude/skills/nobackend
```

Use `npm run install-skill -- --project` (run it from your project folder) to install into that project's `.claude/skills/` instead. In Claude Code, run `/reload-skills` if `/nobackend` is not listed yet.

What `/nobackend` does:
- **Config exists:** starts your app with sample API responses and tells you the app URL and the `/__demo` page.
- **No config:** tells you which files and sample responses are needed and asks before creating anything.
- **It fails:** reads the start log and tells you the cause and what to do next.

`/nobackend empty` starts with the `empty` scenario. The skill runs the `demo-mode` CLI and never edits your app code without asking. Claude Code asks you to approve the commands it runs (or allow `Bash(node */.claude/skills/nobackend/scripts/nobackend.mjs *)` in your permissions).

## How it works

1. `demo-mode run` starts a small HTTP server on `127.0.0.1` (port 4010, or the next free port).
2. It runs your `dev` script (npm, pnpm, yarn or bun is picked from your lock file) as a child process and sets the API environment variable **only for that process**.
3. Your app calls the demo server and gets the sample files you put in `demo/`.
4. When the app stops (or you press Ctrl+C), the demo server stops too.

Use `-- <command>` only when you want to choose the command yourself: `npx demo-mode run -- npm run start`.

If there is no config file, `run` asks whether to run `init` first.

## Add sample responses: drop a file

The file content is the response body.

| File | Route |
|---|---|
| `demo/GET/books.json` | `GET /api/books` |
| `demo/GET/books/[id].json` | `GET /api/books/:id` |
| `demo/POST/books.json` | `POST /api/books` |

Edit or add a file and the next request uses it. No restart.

When the app calls a path you have not registered, the terminal tells you what to do:

```
✗ No sample for GET /api/users
  Create this file: demo/GET/users.json
  Or run:           npx demo-mode add GET /users
```

`npx demo-mode add GET /users` creates the empty file in the right place. Open `http://127.0.0.1:4010/__demo` to see registered routes and recent requests (match / missing).

## Config file (optional)

`demo-mode.config.json`. `init` writes only the one line it detected; everything else has a default.

```json
{
  "$schema": "./node_modules/demo-mode/schema.json",
  "apiEnvVar": "VITE_API_URL"
}
```

| Key | Default | Meaning |
|---|---|---|
| `apiEnvVar` | `"API_URL"` | Env var your app reads its API base URL from |
| `port` | `4010` | Preferred port; the next free one is used if busy |
| `host` | `"127.0.0.1"` | Interface to listen on |
| `basePath` | `"/api"` | URL prefix the app calls |
| `fixturesDir` | `"demo"` | Folder with sample responses |
| `target` | `null` | Real backend URL, used by `record` and `unmatched: "proxy"` |
| `unmatched` | `"404"` | `"404"` or `"proxy"` (forward to `target`) |
| `cors` | `true` | Answer preflight requests and add CORS headers |

Every value is validated. A mistake tells you the file, the entry, why it is wrong and how to fix it.

## Commands

| Command | What it does |
|---|---|
| `demo-mode init` | Create the config, `demo/` and an example; offer a `dev:demo` script (`--yes` skips questions) |
| `demo-mode run [-- <command>]` | Start the demo server, then your app with the env var set |
| `demo-mode start` | Start only the demo server |
| `demo-mode add <METHOD> <path>` | Create an empty sample file for a route |
| `demo-mode list` | Print registered routes as a table |
| `demo-mode validate` | Check config and sample files, then exit (for CI) |
| `demo-mode record --target <url>` | See "Advanced" |

Common options: `--config <path>`, `--port`, `--host`, `--scenario <name>`, `--force`, `--verbose` (stack traces).

## Connect your framework

Your app must read its API base URL from an environment variable.

**Vite** — `VITE_API_URL`
```js
const API = import.meta.env.VITE_API_URL ?? '/api'; // replace hard-coded URLs
fetch(`${API}/books`);
```

**Next.js** — `NEXT_PUBLIC_API_URL`
```js
const API = process.env.NEXT_PUBLIC_API_URL ?? '/api';
fetch(`${API}/books`);
```

**Create React App** — `REACT_APP_API_URL`
```js
const API = process.env.REACT_APP_API_URL ?? '/api';
fetch(`${API}/books`);
```

**Expo** — `EXPO_PUBLIC_API_URL`
```js
const API = process.env.EXPO_PUBLIC_API_URL ?? 'https://api.example.com';
fetch(`${API}/books`); // on a phone/emulator, see "host" below
```

**Plain Node** — `API_URL`
```js
const base = process.env.API_URL;
const books = await (await fetch(`${base}/books`)).json();
```

If your framework is not listed, set `apiEnvVar` in the config to whatever variable your app reads.

## Why it never runs in production

| Situation | Result |
|---|---|
| `NODE_ENV=production` | Does not start, prints the reason, exits non-zero. `--force` cannot override this |
| `DEMO_MODE=off` | Does not start. `run` just runs your command, env untouched |
| `DEMO_MODE=on` | Starts (unless `NODE_ENV=production`) |
| No `DEMO_MODE`, API env var empty or missing everywhere | Starts |
| No `DEMO_MODE`, API env var already has a real address | Skipped: "A real API address is already set". Only `--force` overrides |
| `npm run build` | Not affected. The tool edits no source or build output; the env var exists only in the child process that `run` starts |
| `host` other than `127.0.0.1` | Needs `--host` and prints a warning |
| `CI=true` | Works, and the start message says it is CI |

Env files (`.env`, `.env.local`, `.env.development`, `.env.development.local`) are read only to check whether `apiEnvVar` is set. No other value is printed or stored.

`--host 0.0.0.0` is only needed when a phone or emulator must reach the demo server. Use your computer's LAN address in that case.

## Advanced

**Scenarios.** Add `"scenario": "empty"` to a route in a `routes` file, then run `npx demo-mode run --scenario empty`. Scenario routes are matched first; otherwise the normal route is used. Good for empty and error screens.

**`routes` files.** Use these when you need a status code, delay, headers or a body file:

```json
{
  "routes": [
    { "method": "GET", "path": "/books/:id", "body": { "id": "{{params.id}}", "page": "{{query.page}}" } },
    { "method": "POST", "path": "/books", "status": 201, "delay": 300, "headers": { "Location": "/books/3" }, "body": { "id": 3 } },
    { "method": "GET", "path": "/books/error", "status": 500, "bodyFile": "errors/server-error.json" }
  ]
}
```

Substituted values are strings. Duplicate method + path pairs are reported at start-up.

**Recording.** `npx demo-mode record --target https://api.example.com` forwards requests to the real server and saves responses to `demo/recorded/*.json`. `Authorization`, `Cookie`, `Set-Cookie` and headers containing `token`, `key` or `secret` are never saved. Existing files are not overwritten.

**Proxy.** Set `"unmatched": "proxy"` and `"target"` to send unregistered routes to the real backend.

**Every response** carries `X-Demo-Mode: true`.

## Decisions

- Node.js 20+, ESM, TypeScript strict. Server uses `node:http`. Dependencies: `cac`, `zod`, `dotenv` (parse only).
- The tool name lives in one constant (`src/constants.ts`).
- If the default port is busy, the next free port is used and passed to the app.
- The CLI uses English messages. The 404 JSON `hint` text follows the original spec (Korean).
- The example Vite app is plain JavaScript (no TypeScript, no React plugin) to keep it small.
- Examples depend on the local package with `file:../..`.
- Out of scope: in-browser fetch interception, GraphQL, GUI, auth flow simulation, mobile-only features.

## License

MIT
