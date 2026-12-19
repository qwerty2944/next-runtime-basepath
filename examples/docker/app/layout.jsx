import Link from "next/link";
import { withBasePath } from "next-runtime-basepath";

export const metadata = { title: "next-runtime-basepath example" };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", maxWidth: 640, margin: "48px auto", padding: "0 16px", lineHeight: 1.6 }}>
        <header style={{ display: "flex", alignItems: "center", gap: 16 }}>
          {/* A URL written by hand: Next does not prefix it, withBasePath() does. */}
          <img src={withBasePath("/logo.svg")} width={32} height={32} alt="" />
          {/* <Link> gets the base path from Next. */}
          <Link href="/">Home</Link>
          <Link href="/about">About</Link>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
