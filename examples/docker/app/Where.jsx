"use client";

import { usePathname } from "next/navigation";
import { getBasePath } from "next-runtime-basepath";

/** Shows the base path this server runs under and the path inside the app. */
export function Where() {
  const pathname = usePathname();
  return (
    <p>
      Base path: <code>{getBasePath() || "(root)"}</code>, path inside the app: <code>{pathname}</code>
    </p>
  );
}
