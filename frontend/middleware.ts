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
