import { getBasePath, withBasePath } from "next-runtime-basepath";

export default function handler(req, res) {
  res.status(200).json({ basePath: getBasePath(), about: withBasePath("/about"), url: req.url });
}
