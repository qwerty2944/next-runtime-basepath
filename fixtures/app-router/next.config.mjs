import { withRuntimeBasePath } from "next-runtime-basepath/config";

export default withRuntimeBasePath({
  output: "standalone",
  async redirects() {
    return [{ source: "/legacy", destination: "/about", permanent: false }];
  },
  async headers() {
    return [
      { source: "/_next/static/:path*", headers: [{ key: "x-fixture-static", value: "1" }] },
      { source: "/_next/static/:path*", missing: [{ type: "header", key: "x-skip" }], headers: [{ key: "x-fixture-missing", value: "1" }] },
    ];
  },
});
