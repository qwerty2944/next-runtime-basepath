# Docker example

A small Next.js app, built into one image and started three times with a different `BASE_PATH`, behind one nginx.

```sh
docker compose up --build
```

- http://localhost:8080/
- http://localhost:8080/dashboard
- http://localhost:8080/team/tools

All three are the same image. The containers run with a read-only root filesystem.

What to look at:

- [`next.config.mjs`](next.config.mjs): the config wrapped with `withRuntimeBasePath()`, without a `basePath`.
- [`package.json`](package.json): `next build && next-runtime-basepath`.
- [`Dockerfile`](Dockerfile): the usual standalone image. The only change is `--import ./basepath-register.mjs` in `CMD`.
- [`compose.yaml`](compose.yaml): one build, three `BASE_PATH` values.
- [`app/layout.jsx`](app/layout.jsx) and [`app/ApiCall.jsx`](app/ApiCall.jsx): `<Link>` needs nothing, URLs written by hand go through `withBasePath()`.

To use it in your own app, copy `Dockerfile`, `compose.yaml` and `nginx.conf` next to an app set up as described in the main README.
