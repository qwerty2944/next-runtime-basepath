# Changelog

## 0.1.1

- `next-runtime-basepath --help` prints the usage instead of running `prepare`.

## 0.1.0

First release.

- `withRuntimeBasePath()` config wrapper.
- Preload hook for `output: "standalone"`, and `next-runtime-basepath start` for `next start`.
- `withBasePath`, `stripBasePath`, `hasBasePath`, `getBasePath` helpers.
- `BASE_PATH_UNPREFIXED` for health probes.
