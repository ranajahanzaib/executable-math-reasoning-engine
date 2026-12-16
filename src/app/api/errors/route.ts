import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const limit = request.nextUrl.searchParams.get("limit") ?? "5";
  const offset = request.nextUrl.searchParams.get("offset") ?? "0";
  const query = request.nextUrl.searchParams.get("q") ?? "";
  if (
    !/^\d+$/.test(limit) ||
    Number(limit) < 1 ||
    Number(limit) > 5 ||
    !/^\d+$/.test(offset) ||
    Number(offset) > 100000 ||
    new TextEncoder().encode(query).byteLength > 256
  ) {
    return NextResponse.json(
      { error: { message: "invalid failure-case filters" } },
      { status: 400 },
    );
  }
  const base = process.env.MATH_ORCHESTRATOR_URL ?? "http://127.0.0.1:8080";
  try {
    const search = new URLSearchParams({ limit, offset, q: query });
    const response = await fetch(`${base}/api/v1/errors?${search}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    const text = await response.text();
    if (text.length > 12 * 1024 * 1024)
      return NextResponse.json(
        { error: { message: "failure-case response is too large" } },
        { status: 502 },
      );
    return new NextResponse(text, {
      status: response.status,
      headers: { "content-type": "application/json" },
    });
  } catch {
    return NextResponse.json(
      {
        error: {
          message:
            "Failure explorer is unavailable. Start the Go orchestrator.",
        },
      },
      { status: 503 },
    );
  }
}
