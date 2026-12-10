import { NextResponse } from "next/server";

export function proxy(request) {
  if (request.nextUrl.pathname === "/old") {
    return NextResponse.redirect(new URL(`${request.nextUrl.basePath}/about`, request.url));
  }
  return NextResponse.next();
}

export const config = { matcher: ["/old", "/about"] };
