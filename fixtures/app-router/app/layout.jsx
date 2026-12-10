import Link from "next/link";
import { withBasePath } from "next-runtime-basepath";
import { PathnameProbe } from "../components/PathnameProbe.jsx";
import "./globals.css";

export const metadata = { title: "fixture", icons: { icon: withBasePath("/icon.png") } };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <nav>
          <Link href="/" data-testid="nav-home">home</Link> <Link href="/about" data-testid="nav-about">about</Link>{" "}
          <Link href="/long" data-testid="nav-long">long</Link> <a href={withBasePath("/about")} data-testid="raw-about">raw</a>
        </nav>
        <PathnameProbe />
        {children}
      </body>
    </html>
  );
}
