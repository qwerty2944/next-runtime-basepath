import { withBasePath } from "next-runtime-basepath";

export default function handler(_req, res) {
  res.redirect(307, withBasePath("/ssr"));
}
