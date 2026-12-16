import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET() {
  const base = process.env.MATH_ORCHESTRATOR_URL ?? "http://127.0.0.1:8080";
  try {
    const response = await fetch(`${base}/ready`, {
      cache: "no-store",
      signal: AbortSignal.timeout(3500),
    });
    const body = await response.text();
    if (body.length > 4096)
      return NextResponse.json(
        { ready: false, error: "readiness response is too large" },
        { status: 502 },
      );
    return new NextResponse(body, {
      status: response.status,
      headers: { "content-type": "application/json" },
    });
  } catch {
    return NextResponse.json(
      { ready: false, error: "Go orchestrator or Rust engine is unavailable" },
      { status: 503 },
    );
  }
}
