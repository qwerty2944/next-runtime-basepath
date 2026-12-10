import { getBasePath } from "next-runtime-basepath";

export function getServerSideProps({ resolvedUrl }) {
  return { props: { basePath: getBasePath(), resolvedUrl } };
}

export default function Ssr({ basePath, resolvedUrl }) {
  return (
    <main>
      <h1 data-testid="title">ssr</h1>
      <span data-testid="ssr-base">[{basePath}]</span> <span data-testid="resolved">{resolvedUrl}</span>
    </main>
  );
}
