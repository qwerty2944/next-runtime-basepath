# next-runtime-basepath

Next.js 앱을 한 번만 빌드하고, 아무 basePath 로나 띄웁니다. [English](README.md)

```sh
docker run -e BASE_PATH=/           my-app   # https://example.com/
docker run -e BASE_PATH=/dashboard  my-app   # https://example.com/dashboard
docker run -e BASE_PATH=/team/tools my-app   # https://example.com/team/tools
```

Next.js 는 [`basePath`](https://nextjs.org/docs/app/api-reference/config/next-config-js/basePath) 를 빌드할 때 고정합니다. 값이 클라이언트 번들, 매니페스트, 프리렌더 HTML, RSC 페이로드에 박히기 때문에 경로가 바뀌면 다시 빌드해야 합니다. 고객사 리버스 프록시 뒤에 설치하는 온프렘 제품, 이미지 하나를 여러 환경으로 승격하는 배포, 하위 경로에 올리는 프리뷰처럼 경로를 배포할 때 알게 되는 경우에 문제가 됩니다.

이 패키지는 basePath 를 실행 시점 설정으로 바꿉니다. 빌드에는 자리표시자를 넣고, 서버가 뜰 때 작은 프리로드 훅이 메모리에서 실제 값으로 바꿉니다.

- **이미지 하나로 모든 경로**: 루트 배포 포함. `BASE_PATH` 만 바꿔 재기동하면 됩니다.
- **디스크에 쓰지 않습니다**: `readOnlyRootFilesystem: true` 에서 동작합니다. `sed` 로 `.next` 를 고치는 엔트리포인트 스크립트가 필요 없습니다.
- **RSC 페이로드가 깨지지 않습니다**: 길이가 앞에 붙는 행은 길이까지 다시 씁니다. `.rsc` 파일과 프리렌더 HTML 안에 든 flight 데이터 모두 처리합니다.
- **Next 의 `server.js` 를 그대로 진입점으로 씁니다**: 커스텀 서버도, Next 패치도 없습니다.
- App Router · Pages Router, 터보팩 · 웹팩, `output: "standalone"` · `next start` 를 지원합니다.

## 빠른 시작

```sh
npm install next-runtime-basepath
```

**1. Next 설정을 감쌉니다**

```js
// next.config.mjs
import { withRuntimeBasePath } from "next-runtime-basepath/config";

export default withRuntimeBasePath({
  output: "standalone",
  // 나머지 설정. basePath 는 적지 않습니다.
});
```

**2. 빌드 뒤에 CLI 를 실행합니다**

```json
{
  "scripts": {
    "build": "next build && next-runtime-basepath"
  }
}
```

빌드를 점검하고, 의존성 없는 파일 하나(`basepath-register.mjs`)를 standalone 의 `server.js` 옆에 복사합니다.

**3. 훅을 얹어 서버를 띄웁니다**

```dockerfile
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public

CMD ["node", "--import", "./basepath-register.mjs", "server.js"]
```

```sh
BASE_PATH=/dashboard node --import ./basepath-register.mjs server.js
```

루트 배포는 `BASE_PATH` 를 비우거나 `/` 로 둡니다. 개발할 때는 `BASE_PATH=/dashboard next dev` 가 평소대로 동작합니다.

확장자 없이 `server` 로 띄워도 되고, `server.js` 를 불러오는 래퍼 스크립트(`require("./server.js")`, `import("./server.js")`)로 띄워도 됩니다. 훅은 `server.js` 가 로드되는 순간 붙습니다.

[`examples/docker`](examples/docker) 는 이미지 하나를 nginx 뒤 세 경로에 `docker compose up` 으로 띄웁니다.

## 직접 쓴 URL

`<Link>`, `useRouter()`, `redirect()` 는 basePath 를 알아서 붙입니다. `next/image` 도 정적으로 import 한 이미지(`src={logo}`)에는 붙입니다. 직접 쓴 URL 은 이 패키지와 상관없이 Next 가 손대지 않습니다. `next/image` · `next/script` 에 문자열로 준 `src`(`<Image src="/logo.png">`)도 여기에 들어가서, basePath 아래에서는 404 가 납니다.

```tsx
import { withBasePath, stripBasePath } from "next-runtime-basepath";

window.location.href = withBasePath("/login");
await fetch(withBasePath("/api/items"));
<a href={withBasePath("/files/report.pdf")}>보고서</a>
<Image src={withBasePath("/logo.png")} width={64} height={64} alt="" /> // next/image

const appPath = stripBasePath(window.location.pathname); // "/dashboard/settings" -> "/settings"
```

`withBasePath("/")` 는 basePath 그대로(`/dashboard`, 루트면 `/`)를 돌려줍니다. Next 가 홈 페이지를 내주는 주소입니다. `trailingSlash: true` 면 `/dashboard/` 입니다. 빌드 때 미리 렌더링한 페이지에서는 어느 쪽이든 `/dashboard/` 이고, Next 가 한 번 리다이렉트합니다.

`process.env.NEXT_PUBLIC_BASE_PATH` 도 정의됩니다. 접두 문자열로만 쓰세요. `${process.env.NEXT_PUBLIC_BASE_PATH}/x` 는 괜찮고, `.length` 나 `=== ""` 는 안 됩니다(아래 한계 참고).

### 검사 규칙

ESLint 플러그인이 감싸야 할 URL 을 찾아 주고, `--fix` 로 고쳐 줍니다. 빌드 시점 `basePath` 를 쓰는 프로젝트에도 쓸 수 있습니다.

```js
// eslint.config.mjs
import basePath from "next-runtime-basepath/eslint";

export default [
  basePath.configs.recommended,
  // 테스트는 경로를 그대로 비교하는 일이 많아서 끕니다.
  { files: ["**/*.test.*"], rules: { "next-runtime-basepath/require-base-path": "off" } },
];
```

`/` 로 시작하는(`//` 제외) 문자열 · 템플릿 리터럴을 아래 자리에서 찾습니다.

- `fetch()`, `new Request()`, `new EventSource()`, `navigator.sendBeacon()`
- `location.href = …`, `location = …`, `location.assign()` · `replace()`, `window.open()`, `history.pushState()` · `replaceState()`. `location` 은 전역 객체만 봅니다(`window.location`, `document.location`, `globalThis.location`, `self.location` 포함). 다른 창의 것(`frame.contentWindow.location.href = …`)은 알리기만 하고 고치지 않습니다.
- `new URL("/x", request.url)`. 기준이 `req.nextUrl` · `location.origin` 일 때만 잡고, 다른 기준은 다른 호스트로 봅니다.
- `Location` 헤더: `{ headers: { Location: … } }`, `headers.set("Location", …)` · `append()`. 받는 쪽이 헤더로 보일 때(`headers`, `res.headers`, `responseHeaders`, `new Headers()`)만 고칩니다. URL 파라미터(`searchParams.set("location", …)`)는 건너뛰고, 그 밖의 것은 알리기만 합니다.
- 일반 HTML 요소(`<a>`, `<img>`, `<form>`)의 `href`, `src`, `action`, `formAction`, `poster`, `data`. `srcSet` 은 알리기만 하고 고치지 않습니다.
- `next/image` · `next/legacy/image` · `next/script` 를 default import 한 컴포넌트의 `src`. 이름을 뭐라고 붙였든 잡습니다. `<Link>` 같은 다른 컴포넌트는 건너뜁니다.

고칠 때는 문자열을 `withBasePath(...)` 로 감싸고 import 를 넣습니다. 파일 최상위에 이미 `withBasePath` 가 있으면(import, 함수, 변수) 그것을 씁니다. 한 파일에 고칠 곳이 여럿이면 `--fix` 가 첫 회차에 import 를 넣고 다음 회차에 나머지를 감쌉니다. 회차는 ESLint 가 알아서 돌립니다.

고치면 파일이 깨질 수 있는 곳은 알리기만 합니다. CommonJS 파일(`.cjs`, `sourceType: "commonjs"`)은 `import` 를 넣을 수 없어서, 함수가 이미 있을 때만 고칩니다. `withBasePath` 라는 이름의 매개변수나 지역 변수가 함수를 가리는 곳도 고치지 않습니다.

| 옵션 | 뜻 |
|---|---|
| `ignore` | 앱 경로가 아닌 것. 예: 같은 호스트의 다른 서비스 `["/oauth2"]` |
| `helper` | 감쌀 함수 이름. 기본 `withBasePath` |
| `importSource` | 파일에 함수가 없을 때 가져올 곳. 기본 `next-runtime-basepath` |

문자열 리터럴만 봅니다. 변수에 담아 조립하거나 다른 곳에서 받아 온 URL 은 따라가지 않습니다.

CommonJS 설정 파일에서는 `require("next-runtime-basepath/eslint")` 가 default import 와 같은 플러그인을 돌려줍니다.

## 다시 빌드하거나 `sed` 를 쓰는 방식과 비교

| | 경로마다 빌드 | 기동할 때 `.next` 에 `sed` | next-runtime-basepath |
|---|---|---|---|
| 산출물 하나로 모든 경로 | 아니오 | 예 | 예 |
| 읽기 전용 루트 파일시스템 | 예 | 아니오 | 예 |
| 같은 산출물로 루트 배포 | 아니오 | 따로 처리하지 않으면 라우트 정규식이 깨짐 | 예 |
| 긴 문자열이 든 RSC 페이로드 | 예 | 깨짐(길이 접두가 옛 값) | 예 |
| `next/image` URL(`%2F` 로 인코딩된 경로) | 예 | 단순 패턴으로는 놓침 | 예 |
| 기동 비용 | 없음 | 모든 파일을 다시 씀 | `.next/static` 을 한 번 훑음(밀리초) |

RSC 항목이 가장 늦게 드러납니다. React 는 1024자 이상인 문자열을 길이가 앞에 붙는 행(`id:T<16진 길이>,<본문>`)으로 보냅니다. 그 안의 자리표시자를 길이가 다른 경로로 바꾸면 클라이언트가 스트림 중간에서 해석을 멈춥니다. 화면은 HTML 로 그려지지만 하이드레이션이 실패합니다. 긴 글이 있는 페이지에서, 일부 경로 길이에서만 나타납니다.

## 옵션

모두 서버가 뜰 때 읽는 환경 변수입니다.

| 변수 | 뜻 |
|---|---|
| `BASE_PATH` | basePath. 영문자 · 숫자 · `-` · `_` 로 된 세그먼트만 허용합니다(`/app`, `/team/app`). 비우거나 `/` 면 루트. 그 밖의 값은 기동을 거부합니다. |
| `BASE_PATH_UNPREFIXED` | 접두 없이 들어와도 앱으로 넘길 경로 목록(쉼표 구분). 접두를 모르는 probe 용: `/api/health,/api/internal/*`. `/x/*` 는 `/x` 자신과 그 아래를 모두 뜻합니다. 점 세그먼트(`..`, `%2e%2e`)가 든 경로는 넘기지 않습니다. |
| `NEXT_RUNTIME_BASEPATH_DIST_DIR` | `distDir` 이 `.next` 가 아니고 `next-runtime-basepath start` 를 쓸 때 |
| `NEXT_RUNTIME_BASEPATH_QUIET` | 기동 로그 한 줄을 끔 |
| `NEXT_RUNTIME_BASEPATH=off` | 훅을 끔 |

### standalone 없이

```sh
BASE_PATH=/dashboard npx next-runtime-basepath start        # next start 대신
```

### 리버스 프록시

접두를 지우지 말고 그대로 넘깁니다. 빌드 때 `basePath` 를 준 앱과 똑같이 `/dashboard/_next/...` 를 받아야 합니다.

### 쿠버네티스 probe

```yaml
env:
  - { name: BASE_PATH, value: /dashboard }
  - { name: BASE_PATH_UNPREFIXED, value: /api/health }
livenessProbe:
  httpGet: { path: /api/health, port: 3000 }
```

요청은 실제 핸들러로 넘어갑니다. 대신 답하지 않습니다.

## 한계

조용히 깨지는 대신 이유를 알리고 기동을 거부하는 경우:

- **`cacheComponents` / Partial Prerendering**: postponed 상태가 길이 접두 + 압축 형식입니다.
- **`experimental.sri`**: 무결성 해시가 자리표시자 빌드 기준입니다.
- **`output: "export"`**: 치환할 서버가 없습니다.
- **훅이 알아보지 못한 standalone 서버**: 예를 들어 래퍼가 이름을 바꾼 `server.js` 사본을 불러올 때. 이름은 `server.js` 그대로 두세요.
- **허용 문자 밖의 `BASE_PATH`**.

알아 둘 것:

- **실행 중 다시 만든 페이지는 `.next` 가 아니라 메모리에 캐시됩니다.** 래퍼가 `experimental.isrFlushToDisk: false` 를 넣습니다. 그러지 않으면 Next 가 프리렌더 페이지를 빌드 폴더에 다시 쓰는데, 그 사본에 쓴 서버의 basePath 가 들어갑니다. ISR 은 계속 동작하고, 재기동하면 빌드 시점 페이지에서 다시 시작합니다. 디스크의 fetch 캐시도 같은 스위치의 영향을 받습니다.
- **`assetPrefix` / CDN**: 자리표시자가 든 청크는 훅이 도는 서버가 고쳐서 내보냅니다. 그 서버에서 당겨 가는 CDN 은 되고, `.next/static` 을 파일로 올리는 방식은 안 됩니다.
- **값으로 계산하지 마세요.** 압축기는 빌드할 때 문자열 상수를 봅니다. `basePath.length` 나 `basePath === ""` 는 그때 자리표시자 기준으로 계산될 수 있습니다. `withBasePath()`, `stripBasePath()`, `hasBasePath()` 를 쓰세요.
- **고쳐서 내보내는 청크에는 proxy / 미들웨어가 돌지 않습니다**(`/_next/static` 아래 파일 몇 개). 설정의 `headers()` 규칙은 `has` / `missing` 조건까지 적용됩니다.
- **다른 값은 바꾸지 않습니다.** 같은 방식으로 `NEXT_PUBLIC_*` 를 실행 시점에 바꿀 수는 없습니다. `process.env.NEXT_PUBLIC_FLAG === "true"` 는 컴파일러가 판정하고 진 쪽 분기를 지웁니다. basePath 는 Next 가 접두로만 쓰기 때문에 됩니다. 실행 시점 환경 변수는 [next-runtime-env](https://github.com/expatfile/next-runtime-env) 를 보세요.

## 동작 원리

`withRuntimeBasePath()` 가 `next build` 동안 `basePath` 를 자리표시자로 넣습니다. 서버가 뜰 때 Next 의 진입점보다 먼저 훅이 돌아서

1. 모듈 소스(`server.js` 의 설정, 서버 청크)의 자리표시자를 [`module.registerHooks`](https://nodejs.org/api/module.html#moduleregisterhooksoptions) 로 바꾸고,
2. 빌드 폴더 안 파일에 대한 `fs.readFileSync` · `fs.readFile` · `fs.promises.readFile` 을 감싸서 매니페스트와 HTML 은 글자 치환, RSC 페이로드는 행 단위 치환을 하고,
3. 자리표시자가 든 클라이언트 청크와 CSS 몇 개는 Next 와 같은 캐시 · 압축 · 헤더로 메모리에서 직접 답합니다.

빌드 폴더 안에서만, 그리고 프로덕션 Next 서버 프로세스에서만 동작합니다. `NODE_OPTIONS` 가 `next build` 로 새어 들어가도 아무 일도 하지 않습니다. 자세한 내용은 [docs/how-it-works.md](docs/how-it-works.md).

## 호환

| | 테스트한 범위 |
|---|---|
| Next.js | 15.5, 16.5 (`next@canary` 는 주 1회) |
| 번들러 | 터보팩, 웹팩 |
| 라우터 | App Router, Pages Router(i18n 포함) |
| 서버 | `output: "standalone"`(ESM · CommonJS `server.js`), `next start` |
| Node.js | 24 이상 |

이 방식은 공개 API 가 아니라 Next 의 빌드 산출물 구조에 기대고 있습니다. Next 새 버전에서 깨질 수 있고, canary 잡은 그걸 일찍 알아채려고 둔 것입니다. 운영에 쓴다면 Next 버전을 고정하고, 빌드한 이미지에 자체 스모크 테스트를 돌리세요.

## 라이선스

MIT
