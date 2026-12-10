import Image from "next/image";
import picture from "../public/picture.png";

export default function Home() {
  return (
    <main>
      <h1 data-testid="title">home</h1>
      <Image src={picture} alt="static import" width={32} height={32} data-testid="image" />
    </main>
  );
}
