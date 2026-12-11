# Docker example

Copy `Dockerfile`, `compose.yaml` and `nginx.conf` into a Next.js app that is set up as described in the main README, then:

```sh
docker compose up --build
```

- http://localhost:8080/
- http://localhost:8080/dashboard
- http://localhost:8080/team/tools

All three are the same image. The containers run with a read-only root filesystem.
