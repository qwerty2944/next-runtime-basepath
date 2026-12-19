"use client";

import { useEffect, useState } from "react";
import { withBasePath } from "next-runtime-basepath";

/** Calls a route handler. fetch() URLs are written by hand, so they need withBasePath(). */
export function ApiCall() {
  const [answer, setAnswer] = useState("...");
  useEffect(() => {
    fetch(withBasePath("/api/hello"))
      .then((response) => response.json())
      .then((body) => setAnswer(body.message))
      .catch(() => setAnswer("request failed"));
  }, []);
  return (
    <p>
      <code>fetch(withBasePath("/api/hello"))</code> answered: <strong>{answer}</strong>
    </p>
  );
}
