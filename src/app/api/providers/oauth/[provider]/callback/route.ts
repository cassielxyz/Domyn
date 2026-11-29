import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireWorkspaceRole } from "@/lib/auth/session";
import { attachSealedVaultCookie } from "@/lib/auth/vault-cookie";
import { connectWorkspaceProvider } from "@/lib/providers/connections";
import {
  exchangeProviderOAuthCode,
  getOAuthConfig,
  isOAuthCapableProvider,
  OAUTH_STATE_COOKIE_NAME,
  verifyOAuthStateCookie,
} from "@/lib/providers/oauth";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ provider: string }> },
) {
  try {
    const ctx = await requireWorkspaceRole("provider:manage", request.headers);
    const { provider } = await context.params;
    const isHttps = request.nextUrl.protocol === "https:";

    const stored = verifyOAuthStateCookie(
      request.cookies.get(OAUTH_STATE_COOKIE_NAME)?.value,
    );
    const fallbackReturn = stored?.returnTo || "/";
    const redirectBack = new URL(fallbackReturn, request.nextUrl.origin);

    const clearAndRedirect = (res: NextResponse) => {
      res.cookies.delete(OAUTH_STATE_COOKIE_NAME);
      return res;
    };

    const providerError = request.nextUrl.searchParams.get("error");
    if (providerError) {
      redirectBack.searchParams.set("oauth_error", providerError);
      redirectBack.searchParams.set("provider", provider);
      return clearAndRedirect(NextResponse.redirect(redirectBack));
    }

    const code = request.nextUrl.searchParams.get("code");
    const state = request.nextUrl.searchParams.get("state");

    if (
      !isOAuthCapableProvider(provider) ||
      !stored ||
      !code ||
      !state ||
      stored.state !== state ||
      stored.workspaceId !== ctx.workspace.id ||
      stored.provider !== provider
    ) {
      redirectBack.searchParams.set("oauth_error", "invalid_state");
      redirectBack.searchParams.set("provider", provider);
      return clearAndRedirect(NextResponse.redirect(redirectBack));
    }

    const config = getOAuthConfig(provider);
    if (!config) {
      redirectBack.searchParams.set("oauth_error", "unconfigured");
      redirectBack.searchParams.set("provider", provider);
      return clearAndRedirect(NextResponse.redirect(redirectBack));
    }

    const redirectUri = `${request.nextUrl.origin}/api/providers/oauth/${provider}/callback`;
    const { accessToken } = await exchangeProviderOAuthCode({
      config,
      code,
      redirectUri,
      codeVerifier: stored.verifier,
    });

    if (provider === "vercel") {
      await connectWorkspaceProvider({
        workspaceId: ctx.workspace.id,
        actorUserId: ctx.user.id,
        ipAddress: ctx.ipAddress,
        userAgent: ctx.userAgent,
        input: {
          provider: "vercel",
          label: "Vercel OAuth Account",
          authMethod: "oauth",
          accessToken,
        },
      });
    } else {
      await connectWorkspaceProvider({
        workspaceId: ctx.workspace.id,
        actorUserId: ctx.user.id,
        ipAddress: ctx.ipAddress,
        userAgent: ctx.userAgent,
        input: {
          provider: "cloudflare",
          label: "Cloudflare OAuth Account",
          apiToken: accessToken,
        },
      });
    }

    redirectBack.searchParams.set("oauth_connected", provider);
    const response = clearAndRedirect(NextResponse.redirect(redirectBack));
    await attachSealedVaultCookie(response, ctx.workspace.id, isHttps);
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
