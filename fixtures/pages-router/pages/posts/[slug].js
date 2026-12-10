import Link from "next/link";
import { withBasePath } from "next-runtime-basepath";

export function getStaticPaths() {
  return { paths: [{ params: { slug: "first" } }], fallback: "blocking" };
}

// Runs at build time for /posts/first: the helper must return the placeholder there, so that
// the prerendered JSON and HTML are rewritten at runtime like everything else.
export function getStaticProps({ params }) {
  return { props: { slug: params.slug, link: withBasePath(`/posts/${params.slug}`) } };
}

export default function Post({ slug, link }) {
  return (
    <main>
      <h1 data-testid="title">post {slug}</h1>
      <span data-testid="link">{link}</span> <Link href="/" data-testid="nav-home">home</Link>
    </main>
  );
}
