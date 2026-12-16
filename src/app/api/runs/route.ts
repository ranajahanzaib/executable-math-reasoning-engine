import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const limit = request.nextUrl.searchParams.get("limit") ?? "20";
  const offset = request.nextUrl.searchParams.get("offset") ?? "0";
  if (
    !/^\d+$/.test(limit) ||
    Number(limit) < 1 ||
    Number(limit) > 100 ||
    !/^\d+$/.test(offset) ||
    Number(offset) > 100000
  ) {
    return NextResponse.json(
      { error: { message: "invalid run-history pagination" } },
      { status: 400 },
    );
  }
  const base = process.env.MATH_ORCHESTRATOR_URL ?? "http://127.0.0.1:8080";
  try {
    const response = await fetch(
      `${base}/api/v1/runs?limit=${limit}&offset=${offset}`,
      { cache: "no-store", signal: AbortSignal.timeout(3000) },
    );
    const text = await response.text();
    if (text.length > 2 * 1024 * 1024)
      return NextResponse.json(
        { error: { message: "run-history response is too large" } },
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
          message: "Run history is unavailable. Start the Go orchestrator.",
        },
      },
      { status: 503 },
    );
  }
}
