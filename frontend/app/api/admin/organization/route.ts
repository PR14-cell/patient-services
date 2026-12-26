import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";

const BACKEND_URL = (process.env.INTERNAL_API_URL || "http://backend:8000").replace(/\/+$/, "");

export async function GET(req: NextRequest) {
  try {
    const res = await fetch(`${BACKEND_URL}/api/v1/organization`, {
      headers: {
        cookie: req.headers.get("cookie") || "",
        "X-Requested-With": "XMLHttpRequest",
      },
      cache: "no-store",
    });
    const data = await res.json();
    return NextResponse.json(data, { status: res.status });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to fetch organization branding", details: err?.message },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();

    // Forward only the client-supplied CSRF header (never auto-copy the cookie)
    const csrfToken = req.headers.get("x-csrf-token") || "";
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      cookie: req.headers.get("cookie") || "",
      "X-Requested-With": "XMLHttpRequest",
    };
    if (csrfToken) {
      headers["X-CSRF-Token"] = csrfToken;
    }

    const res = await fetch(`${BACKEND_URL}/api/v1/organization`, {
      method: "PATCH",
      headers,
      body: JSON.stringify(body),
    });

    const data = await res.json().catch(() => ({ detail: res.statusText || "Request failed" }));

    if (res.ok) {
      revalidatePath("/", "layout");
      revalidatePath("/admin");
      revalidatePath("/management/dashboard");
      revalidatePath("/employee/dashboard");
      revalidatePath("/patients");
      revalidatePath("/follow-ups");
    }

    return NextResponse.json(data, { status: res.status });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to update organization branding", details: err?.message },
      { status: 500 }
    );
  }
}
