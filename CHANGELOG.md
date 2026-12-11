# Changelog

## Unreleased

- ESLint plugin `next-runtime-basepath/eslint` with the `require-base-path` rule: finds root-relative URLs that Next does not prefix (`fetch`, `<a href>`, `<img src>`, `location.href`, `Location` headers, ...) and wraps them in `withBasePath(...)` with `--fix`.

## 0.1.1

- `next-runtime-basepath --help` prints the usage instead of running `prepare`.

## 0.1.0

First release.

- `withRuntimeBasePath()` config wrapper.
- Preload hook for `output: "standalone"`, and `next-runtime-basepath start` for `next start`.
- `withBasePath`, `stripBasePath`, `hasBasePath`, `getBasePath` helpers.
- `BASE_PATH_UNPREFIXED` for health probes.
