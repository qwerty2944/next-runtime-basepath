import { getBasePath, withBasePath } from "next-runtime-basepath";

export const dynamic = "force-dynamic";

export function GET(request) {
  return Response.json({ basePath: getBasePath(), about: withBasePath("/about"), home: withBasePath("/"), pathname: new URL(request.url).pathname });
}
