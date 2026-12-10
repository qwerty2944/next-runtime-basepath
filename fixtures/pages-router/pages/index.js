import Link from "next/link";
import { useRouter } from "next/router";
import { getBasePath, withBasePath } from "next-runtime-basepath";

export default function Home() {
  const router = useRouter();
  return (
    <main>
      <h1 data-testid="title">home</h1>
      <p>
        asPath=<span data-testid="aspath">{router.asPath}</span> routerBase=<span data-testid="router-base">[{router.basePath}]</span> base=
        <span data-testid="base">[{getBasePath()}]</span>
      </p>
      <Link href="/posts/first" data-testid="nav-post">post</Link> <Link href="/ssr" data-testid="nav-ssr">ssr</Link>{" "}
      <a href={withBasePath("/ssr")} data-testid="raw-ssr">raw</a>
    </main>
  );
}
