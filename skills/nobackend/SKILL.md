---
name: nobackend
description: Run this project's app against sample API responses (no backend URL or API key) and give the user a browser URL. Uses the demo-mode CLI.
argument-hint: "[scenario name | init]"
disable-model-invocation: true
allowed-tools: Bash(node ${CLAUDE_SKILL_DIR}/scripts/nobackend.mjs *) Write(demo/**) Edit(demo/**)
---

# /nobackend

Start the current project's app with sample API responses and tell the user which URL to open.
Reply in the language the user writes in (or their Claude Code language setting). If neither is clear, use English. Be short.

All commands go through one wrapper. It finds the `demo-mode` CLI and passes the arguments on:

```
node ${CLAUDE_SKILL_DIR}/scripts/nobackend.mjs <demo-mode arguments>
```

Never call `npx demo-mode`: that name may resolve to a different package.

## 1. Look at the project

Run `node ${CLAUDE_SKILL_DIR}/scripts/nobackend.mjs status`. It is read-only and prints JSON. Key fields:

- `config.exists`, `config.valid`, `config.problem`
- `routes.count`, `routes.scenarios`
- `devCommand` / `devCommandProblem`, `dependenciesInstalled`
- `suggestedEnvVar`, `framework`
- `apiAddress` (whether a real address is already set; the value is never shown)
- `decision.action`: `start`, `skip` or `block`, with `decision.reason`

If the wrapper says the CLI was not found, show its message and stop.

## 2. No config yet (`config.exists` is false)

Do not create anything yet. Tell the user, in a few lines:

- `demo-mode.config.json` will be created with one line: the env var the app reads (`suggestedEnvVar`).
- `demo/example.json` will be created, plus a `dev:demo` script in `package.json`.
- For each API path the app calls, a sample file such as `demo/GET/books.json` is needed. Its content is the response body. To find the paths, search the source for `fetch(`, `axios`, and the env var; list them.
- The app must read its API base URL from that env var. If a URL is hard-coded, say which file and the one-line change. Do not edit app code unless the user asks.

Ask whether to go ahead (use AskUserQuestion). If the argument is `init`, the user already agreed: do not ask, just list what you are creating and go on. If the user agrees:

1. `... nobackend.mjs init --yes`
2. For each path the app's main screens call: `... nobackend.mjs add GET /books`, then write a realistic response in that file, matching the fields the app reads. A file-drop file always answers 200 with its content as the body.
   For a status code, delay or headers (for example an error screen with status 500), use a `routes` file such as `demo/errors.json` instead: `{ "routes": [{ "method": "GET", "path": "/books/error", "status": 500, "body": { "error": "Server error" } }] }`. Do this only for paths the user wants to see fail; skip optional error or empty cases unless asked.
3. `... nobackend.mjs validate`, then continue with step 3.

If the user declines, stop and say what is missing.

## 3. Start it

Preconditions, from `status`:

- `config.valid` is false → show `config.problem` (it already says what, why and how to fix). Stop.
- `dependenciesInstalled` is false → say to install dependencies first (use the project's package manager). Do not install unless asked.
- `devCommand` is null → show `devCommandProblem`. Offer `run -- <command>` with the command the user names.
- `decision.action` is `block` → NODE_ENV=production. Explain; nothing can override it. Stop.
- `decision.action` is `skip` and `apiAddress.set` is true → a real API address is already set, so the app would call the real backend. Tell the user. Only if they explicitly want sample data anyway, add `--force`.
- `decision.action` is `skip` for `DEMO_MODE=off` → tell the user to unset it.

Then start in the background (Bash with `run_in_background: true`). Append `--scenario <name>` if the user gave a scenario name as the argument (`init` is not a scenario):

```
node ${CLAUDE_SKILL_DIR}/scripts/nobackend.mjs run
```

Wait a few seconds, then read the background output. Look for:

- `Demo mode ON` and the demo server address (`http://127.0.0.1:<port>/api`)
- The app's own URL (for Vite `Local: http://...`, for Next.js `Local: http://...`)

Report:

1. The app URL to open in the browser.
2. The demo server inspect page: `http://127.0.0.1:<port>/__demo` (registered routes and recent requests).
3. How many routes are registered, and the scenarios available (`--scenario <name>` for empty or error screens).
4. That it keeps running in the background, and how to stop it.

Do not claim the screen shows the sample data unless you have seen it. You can check that the demo server answers: ask the user to open the URL, or request one route with `curl` (allowed only if the user's permissions allow it).

## 4. If it fails

Read the start log. The CLI's errors have the form `✗ problem / Why / Fix`. Quote the problem, explain the cause, and give the next step. Common cases:

| Log | Cause | Next step |
|---|---|---|
| `command not found` (e.g. vite) | dependencies not installed | install dependencies |
| `No command to run` | no `dev` or `start` script | `run -- <command>` |
| `Invalid config in …` | config or sample file mistake | edit the named file and entry, then `validate` |
| `No sample for GET /…` | the app called an unregistered path | `add <METHOD> <path>` and fill the file; no restart needed |
| `... was busy` | default port taken | nothing; the next free port is used and passed to the app |
| `Demo mode skipped` | real API address set | see step 3 |
| app starts but shows an error or empty screen | the app may not read the env var, or the sample body shape differs | open `/__demo` to see which requests matched, then check the env var in the app code |

## Safety rules

- Never set `NODE_ENV=production`, never use `--force` to get around it (it cannot).
- Never print values from `.env` files. `status` only reports whether the variable is set.
- Never edit app source, `package.json`, or build output without the user agreeing. `init --yes` edits `package.json` only to add `dev:demo`; say so before running it.
- The env var is set only for the child process that `run` starts. Production builds are never affected.
