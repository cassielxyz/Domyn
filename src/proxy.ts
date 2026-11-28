import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  generateOpaqueId,
  signWorkspaceToken,
  verifyWorkspaceToken,
  WORKSPACE_COOKIE_NAME,
  WORKSPACE_INTERNAL_HEADER,
} from "@/lib/auth/workspace-cookie";

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Redirect legacy Domyn auth screens directly to onboarding / dashboard
  if (pathname === "/login" || pathname === "/register") {
    return NextResponse.redirect(new URL("/", request.url));
  }

  // Only auto-provision browser workspace cookies on HTML page navigations (not /api/*)
  if (pathname.startsWith("/api/") || pathname.startsWith("/_next/")) {
    return NextResponse.next();
  }

  const existingCookie = request.cookies.get(WORKSPACE_COOKIE_NAME)?.value;
  const verified = await verifyWorkspaceToken(existingCookie);
  if (verified) {
    return NextResponse.next();
  }

  const token = await signWorkspaceToken({
    u: generateOpaqueId("usr"),
    w: generateOpaqueId("ws"),
    t: Math.floor(Date.now() / 1000),
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(WORKSPACE_INTERNAL_HEADER, token);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });

  const isHttps =
    request.nextUrl.protocol === "https:" ||
    request.headers.get("x-forwarded-proto") === "https";

  response.cookies.set(WORKSPACE_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isHttps,
    maxAge: 60 * 60 * 24 * 30, // 30 days
  });

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
