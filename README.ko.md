# nobackend

백엔드 주소나 API 키가 없어도 샘플 API 응답으로 앱 화면을 확인합니다.
Claude Code에서는 `/nobackend`로, 터미널에서는 CLI로 쓸 수 있습니다.

[English README](README.md)

> 프로젝트 이름은 **nobackend**입니다. 지금은 패키지와 명령줄 도구 이름이 `demo-mode`입니다.

## `/nobackend` 스킬 설치 (Claude Code)

Node.js 20 이상과 Claude Code가 필요합니다. 폴더가 두 개 나오므로 명령마다 어디서 실행하는지 적었습니다.

- **저장소 폴더**: 이 저장소를 받은 폴더입니다(예시는 `~/nobackend`).
- **앱 폴더**: 화면을 확인하려는 내 프로젝트입니다.

| 순서 | 실행 위치 | 명령 |
|---|---|---|
| 1 | 아무 폴더 | `git clone https://github.com/ahin042/nobackend.git ~/nobackend` |
| 2 | **저장소 폴더** | `cd ~/nobackend && npm ci && npm run build` |
| 3 | **저장소 폴더** | `npm run install-skill` (`~/.claude/skills/nobackend`에 설치되어 모든 프로젝트에서 사용) |
| 4 | **앱 폴더** | `npm install`(아직 안 했다면) 후 `claude` |
| 5 | 앱 폴더에서 연 Claude Code | `/nobackend` 입력 |

Claude Code에 `/nobackend`가 안 보이면 `/reload-skills`를 실행하세요.

**한 프로젝트에만 설치하려면** 3번 대신 **앱 폴더**에서 아래를 실행합니다.

```
node ~/nobackend/scripts/install-skill.mjs --project
```

`npm run install-skill -- --project`는 쓰지 마세요. npm이 저장소 폴더 안에서 실행해서 스킬이 저장소에 설치됩니다.

저장소 폴더는 지우지 마세요. 스킬이 그곳에서 빌드한 CLI(`dist/cli.js`)를 호출합니다. `git pull` 후에는 저장소 폴더에서 `npm run build`를 다시 하고, 저장소를 옮겼다면 3번을 다시 실행하세요.

`/nobackend`가 하는 일:
- **설정이 있으면:** 샘플 API 응답으로 앱을 실행하고, 앱 주소와 `/__demo` 페이지 주소를 알려 줍니다.
- **설정이 없으면:** 필요한 파일과 샘플 응답을 알려 주고, 만들기 전에 먼저 물어봅니다. `/nobackend init`은 "만들어도 좋다"는 뜻입니다.
- **실행에 실패하면:** 시작 로그를 읽고 원인과 다음에 할 일을 알려 줍니다.

`/nobackend empty`는 `empty` 시나리오로 시작합니다. 스킬은 `demo-mode` CLI를 실행하고, 묻지 않고 앱 코드를 고치지 않습니다. Claude Code가 실행할 명령의 승인을 물어봅니다(또는 권한에 `Bash(node */.claude/skills/nobackend/scripts/nobackend.mjs *)`를 허용하세요). 앱은 API 주소를 환경변수에서 읽어야 합니다. "프레임워크 연결"을 보세요.

**내 앱 없이 먼저 써 보기:** **저장소 폴더**에서 `cd examples/vite-react-books && npm run dev:demo`를 실행하고 Vite가 알려 주는 주소를 여세요. 예제에는 `.env` 파일이 없습니다.

## Claude Code 없이 CLI로 쓰기

**npm:** 아직 배포하지 않았습니다. 2026-11-29에 `npm view demo-mode`와 `npm view nobackend`가 모두 404를 반환해서, `npm install -D demo-mode`는 아직 동작하지 않습니다. 배포 전에는 묶음 파일로 설치하세요.

| 실행 위치 | 명령 |
|---|---|
| **저장소 폴더** | `npm ci && npm run build && npm pack` (`demo-mode-0.1.0.tgz`가 만들어짐) |
| **앱 폴더** | `npm install -D ~/nobackend/demo-mode-0.1.0.tgz` |
| **앱 폴더** | `npx demo-mode init` |
| **앱 폴더** | `npx demo-mode run` |

npm에 배포된 뒤에는 **앱 폴더**에서 아래 3줄이면 됩니다.

```
npm install -D demo-mode
npx demo-mode init
npx demo-mode run
```

`init`은 프레임워크를 감지해 설정 파일과 샘플 응답을 만들고, `run`은 로컬 서버와 `dev` 스크립트를 함께 실행하면서 앱의 API 주소를 그 서버로 향하게 합니다.

## 동작 방식

1. `demo-mode run`이 `127.0.0.1`에 작은 HTTP 서버를 엽니다(기본 포트 4010, 사용 중이면 다음 빈 포트).
2. `dev` 스크립트를 자식 프로세스로 실행합니다. 패키지 매니저(npm, pnpm, yarn, bun)는 lock 파일로 고릅니다. API 환경변수는 **그 자식 프로세스에만** 들어갑니다.
3. 앱이 데모 서버를 부르면 `demo/` 폴더의 샘플 파일이 응답으로 돌아옵니다.
4. 앱이 끝나거나 Ctrl+C를 누르면 데모 서버도 함께 종료됩니다.

명령을 직접 정하고 싶을 때만 `-- <명령>`을 씁니다. 예: `npx demo-mode run -- npm run start`

설정 파일이 없으면 `run`이 `init`을 지금 실행할지 한 번 묻습니다.

## 샘플 응답 추가: 파일만 놓으면 끝

파일 내용이 그대로 응답 본문이 됩니다.

| 파일 | 경로 |
|---|---|
| `demo/GET/books.json` | `GET /api/books` |
| `demo/GET/books/[id].json` | `GET /api/books/:id` |
| `demo/POST/books.json` | `POST /api/books` |

파일을 고치거나 추가하면 다음 요청부터 바로 반영됩니다. 서버를 다시 켤 필요가 없습니다.

등록하지 않은 경로를 앱이 부르면 터미널에 할 일이 나옵니다.

```
✗ No sample for GET /api/users
  Create this file: demo/GET/users.json
  Or run:           npx demo-mode add GET /users
```

`npx demo-mode add GET /users`를 실행하면 알맞은 위치에 빈 파일이 만들어집니다. 브라우저에서 `http://127.0.0.1:4010/__demo`를 열면 등록된 경로와 최근 요청 기록(맞음/없음)을 볼 수 있습니다.

## 설정 파일 (선택)

`demo-mode.config.json`입니다. `init`은 감지한 한 줄만 적고, 나머지는 기본값을 씁니다.

```json
{
  "$schema": "./node_modules/demo-mode/schema.json",
  "apiEnvVar": "VITE_API_URL"
}
```

| 항목 | 기본값 | 의미 |
|---|---|---|
| `apiEnvVar` | `"API_URL"` | 앱이 API 주소를 읽는 환경변수 이름 |
| `port` | `4010` | 선호 포트. 사용 중이면 다음 빈 포트 |
| `host` | `"127.0.0.1"` | 열어 둘 주소 |
| `basePath` | `"/api"` | 앱이 부르는 URL 접두사 |
| `fixturesDir` | `"demo"` | 샘플 응답 폴더 |
| `target` | `null` | 실제 백엔드 주소. `record`와 `unmatched: "proxy"`에서만 사용 |
| `unmatched` | `"404"` | `"404"` 또는 `"proxy"`(target으로 전달) |
| `cors` | `true` | 사전 요청 처리와 CORS 헤더 |

모든 값은 검증합니다. 틀리면 어느 파일의 어느 항목이 왜 틀렸고 어떻게 고치는지 알려줍니다.

## 명령어

| 명령 | 동작 |
|---|---|
| `demo-mode init` | 설정 파일, `demo/`, 예제 생성. `dev:demo` 스크립트 추가 제안(`--yes`로 질문 생략) |
| `demo-mode run [-- <명령>]` | 데모 서버를 띄우고 환경변수를 넣어 앱 실행 |
| `demo-mode start` | 데모 서버만 실행 |
| `demo-mode add <메서드> <경로>` | 경로용 빈 샘플 파일 생성 |
| `demo-mode list` | 등록된 경로를 표로 출력 |
| `demo-mode validate` | 설정과 샘플 파일 검증 후 종료(CI용) |
| `demo-mode record --target <주소>` | "고급 사용법" 참고 |

공통 옵션: `--config <경로>`, `--port`, `--host`, `--scenario <이름>`, `--force`, `--verbose`(스택 트레이스)

## 프레임워크 연결

앱은 API 기본 주소를 환경변수에서 읽어야 합니다. 하드코딩된 주소는 아래처럼 바꿉니다.

**Vite** — `VITE_API_URL`
```js
const API = import.meta.env.VITE_API_URL ?? '/api';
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
fetch(`${API}/books`); // 실제 기기·에뮬레이터는 아래 host 설명 참고
```

**일반 Node** — `API_URL`
```js
const base = process.env.API_URL;
const books = await (await fetch(`${base}/books`)).json();
```

목록에 없는 프레임워크는 설정 파일의 `apiEnvVar`를 앱이 읽는 변수 이름으로 바꾸면 됩니다.

## 운영 환경에서 켜지지 않는 이유

| 상황 | 결과 |
|---|---|
| `NODE_ENV=production` | 시작하지 않고 이유를 출력한 뒤 0이 아닌 코드로 종료. `--force`로도 못 바꿈 |
| `DEMO_MODE=off` | 켜지지 않음. `run`은 환경변수를 건드리지 않고 앱 명령만 실행 |
| `DEMO_MODE=on` | 켜짐(단, `NODE_ENV=production`이 우선) |
| `DEMO_MODE` 없음, API 환경변수가 어디에도 없거나 빈 값 | 켜짐 |
| `DEMO_MODE` 없음, API 환경변수에 실제 주소가 있음 | 건너뜀. `--force`로만 덮어쓸 수 있음 |
| `npm run build` | 영향 없음. 소스와 빌드 결과물을 수정하지 않고, 환경변수는 `run`이 띄운 자식 프로세스에만 들어감 |
| `host`가 `127.0.0.1`이 아님 | `--host`를 직접 적어야 하고 경고를 출력 |
| `CI=true` | 동작하며 시작 메시지에 CI 환경임을 표시 |

`.env`, `.env.local`, `.env.development`, `.env.development.local`은 `apiEnvVar`가 설정되어 있는지 확인하는 용도로만 읽습니다. 다른 값은 출력하거나 저장하지 않습니다.

`--host 0.0.0.0`은 휴대폰이나 에뮬레이터가 데모 서버에 접속해야 할 때만 필요합니다. 이때는 컴퓨터의 LAN 주소를 쓰세요.

## 고급 사용법

**시나리오.** `routes` 파일의 경로에 `"scenario": "empty"`를 적고 `npx demo-mode run --scenario empty`로 실행하면 그 시나리오 경로를 먼저 찾고, 없으면 기본 경로를 씁니다. 빈 목록·에러 화면 확인용입니다.

**`routes` 파일.** 상태 코드, 지연, 헤더, 본문 파일이 필요할 때 씁니다.

```json
{
  "routes": [
    { "method": "GET", "path": "/books/:id", "body": { "id": "{{params.id}}", "page": "{{query.page}}" } },
    { "method": "POST", "path": "/books", "status": 201, "delay": 300, "headers": { "Location": "/books/3" }, "body": { "id": 3 } },
    { "method": "GET", "path": "/books/error", "status": 500, "bodyFile": "errors/server-error.json" }
  ]
}
```

치환된 값은 문자열입니다. 같은 메서드와 경로가 중복되면 시작할 때 경고합니다.

**녹화.** `npx demo-mode record --target https://api.example.com`은 실제 서버로 요청을 전달하고 응답을 `demo/recorded/*.json`에 저장합니다. `Authorization`, `Cookie`, `Set-Cookie`, 이름에 `token`, `key`, `secret`이 들어간 헤더는 저장하지 않습니다. 이미 있는 파일은 덮어쓰지 않습니다.

**프록시.** `"unmatched": "proxy"`와 `"target"`을 설정하면 등록되지 않은 경로를 실제 백엔드로 보냅니다.

**모든 응답**에는 `X-Demo-Mode: true` 헤더가 붙습니다.

## 결정 사항

- Node.js 20 이상, ESM, TypeScript strict. 서버는 `node:http`. 의존성은 `cac`, `zod`, `dotenv`(parse만).
- 도구 이름은 상수 한 곳(`src/constants.ts`)에서만 관리합니다.
- 기본 포트가 사용 중이면 다음 빈 포트를 쓰고 그 주소를 앱에 넘깁니다.
- CLI 메시지는 영어입니다. 404 JSON의 `hint`는 원래 요구사항대로 한국어입니다.
- 예제 Vite 앱은 크기를 줄이려고 TypeScript와 React 플러그인 없이 JavaScript로 만들었습니다.
- 예제는 `file:../..`로 로컬 패키지를 사용합니다.
- 이번 범위에서 제외: 브라우저 fetch 가로채기, GraphQL, GUI, 인증 흐름 흉내, 모바일 전용 기능

## 라이선스

MIT
