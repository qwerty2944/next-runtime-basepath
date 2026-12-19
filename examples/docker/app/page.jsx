import { ApiCall } from "./ApiCall";
import { Where } from "./Where";

export default function Home() {
  return (
    <>
      <h1>One image, any base path</h1>
      <p>This page was built once, into one image. Each container got its path from the BASE_PATH environment variable when it started.</p>
      <Where />
      <ApiCall />
      <p>
        The same image also answers under <a href="/">/</a>, <a href="/dashboard">/dashboard</a> and <a href="/team/tools">/team/tools</a>.
      </p>
    </>
  );
}
