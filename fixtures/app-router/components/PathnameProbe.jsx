"use client";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { getBasePath, stripBasePath, withBasePath } from "next-runtime-basepath";

export function PathnameProbe() {
  const pathname = usePathname();
  const [browser, setBrowser] = useState(null);
  useEffect(() => setBrowser({ raw: window.location.pathname, stripped: stripBasePath(window.location.pathname), home: withBasePath("/") }), [pathname]);
  return (
    <p>
      pathname=<span data-testid="pathname">{pathname}</span> base=<span data-testid="base">[{getBasePath()}]</span>{" "}
      {browser && <span data-testid="stripped">{browser.stripped}</span>}{" "}
      {browser && <span data-testid="home">{browser.home}</span>}
    </p>
  );
}
