// CommonJS config and (because package.json has no "type") a CommonJS standalone server.js.
const { withRuntimeBasePath } = require("next-runtime-basepath/config");

module.exports = withRuntimeBasePath({
  output: "standalone",
  i18n: { locales: ["en", "ko"], defaultLocale: "en" },
  trailingSlash: false,
});
