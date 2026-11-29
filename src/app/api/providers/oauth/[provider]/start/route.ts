import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import {
  buildProviderAuthorizeUrl,
  generatePkcePair,
  getOAuthConfig,
  isOAuthCapableProvider,
  OAUTH_STATE_COOKIE_NAME,
  sanitizeOAuthReturnPath,
  sealOAuthStateCookie,
} from "@/lib/providers/oauth";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ provider: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole("provider:manage", request.headers);
    const { provider } = await context.params;
    const returnTo = sanitizeOAuthReturnPath(
      request.nextUrl.searchParams.get("returnTo"),
    );

    if (!isOAuthCapableProvider(provider)) {
      const target = new URL(returnTo, request.nextUrl.origin);
      target.searchParams.set("oauth_error", "unsupported");
      target.searchParams.set("provider", provider);
      return NextResponse.redirect(target);
    }

    const config = getOAuthConfig(provider);
    if (!config) {
      const target = new URL(returnTo, request.nextUrl.origin);
      target.searchParams.set("oauth_error", "unconfigured");
      target.searchParams.set("provider", provider);
      return NextResponse.redirect(target);
    }

    const state = crypto.randomBytes(24).toString("base64url");
    const { verifier, challenge } = generatePkcePair();
    const redirectUri = `${request.nextUrl.origin}/api/providers/oauth/${provider}/callback`;
    const authorizeUrl = buildProviderAuthorizeUrl({
      config,
      redirectUri,
      state,
      codeChallenge: challenge,
    });

    const sealed = sealOAuthStateCookie({
      state,
      verifier,
      workspaceId: ctx.workspace.id,
      provider,
      returnTo,
      exp: Date.now() + 10 * 60 * 1000,
    });

    const isHttps = request.nextUrl.protocol === "https:";
    const response = NextResponse.redirect(authorizeUrl);
    response.cookies.set(OAUTH_STATE_COOKIE_NAME, sealed, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: isHttps,
      maxAge: 600,
    });
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
