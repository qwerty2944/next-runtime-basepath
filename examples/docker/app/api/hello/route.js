export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ message: `hello from BASE_PATH="${process.env.BASE_PATH ?? ""}"` });
}
