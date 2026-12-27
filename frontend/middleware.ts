import { NextRequest, NextResponse } from "next/server";

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Always allow local healthcheck probes without redirecting
  if (pathname === "/api/health") {
    return NextResponse.next();
  }

  if (process.env.FORCE_HTTPS === "true") {
    const rawHost = (req.headers.get("host") || "").trim().toLowerCase();
    const host = rawHost.startsWith("[")
      ? rawHost.slice(1, rawHost.indexOf("]") > 0 ? rawHost.indexOf("]") : undefined)
      : rawHost.split(":")[0];
    const isLocalProbe = host === "127.0.0.1" || host === "localhost" || host === "::1";
    const proto = (req.headers.get("x-forwarded-proto") || "").split(",")[0].trim().toLowerCase();

    if (!isLocalProbe && proto === "http") {
      const forwardedHost = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "")
        .split(",")[0]
        .trim();
      const safeHostPattern = /^(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(:\d{1,5})?$/;
      if (forwardedHost && safeHostPattern.test(forwardedHost)) {
        const redirectTarget = new URL(`https://${forwardedHost}${pathname}${req.nextUrl.search}`);
        return NextResponse.redirect(redirectTarget, 308);
      }
      const httpsUrl = req.nextUrl.clone();
      httpsUrl.protocol = "https:";
      return NextResponse.redirect(httpsUrl, 308);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
