import { withBasePath } from "next-runtime-basepath";
import { LongText } from "../../components/LongText.jsx";

// A string of more than 1024 characters is sent as a length-prefixed text row. This one
// contains the base path, so replacing the placeholder changes the row's byte length.
export default function Long() {
  const text = `${"lorem ipsum ".repeat(120)}[docs: ${withBasePath("/docs")}] [한글 ${withBasePath("/about")}] end`;
  return (
    <main>
      <h1 data-testid="title">long</h1>
      <LongText text={text} />
    </main>
  );
}
