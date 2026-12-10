import { headers } from "next/headers";
import { getBasePath } from "next-runtime-basepath";

export const dynamic = "force-dynamic";

export default async function Dynamic() {
  await headers();
  return <h1 data-testid="title">dynamic [{getBasePath()}]</h1>;
}
