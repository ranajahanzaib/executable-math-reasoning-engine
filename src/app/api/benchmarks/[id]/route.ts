import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, context: Context) {
  const { id } = await context.params;
  if (!/^[a-f0-9]{32}$/.test(id))
    return NextResponse.json(
      { error: { message: "invalid benchmark ID" } },
      { status: 400 },
    );
  const base = process.env.MATH_ORCHESTRATOR_URL ?? "http://127.0.0.1:8080";
  try {
    const response = await fetch(`${base}/api/v1/benchmarks/${id}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    const text = await response.text();
    if (text.length > 4 * 1024 * 1024)
      return NextResponse.json(
        { error: { message: "benchmark response is too large" } },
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
            "Benchmark service is unavailable. Start the Go orchestrator.",
        },
      },
      { status: 503 },
    );
  }
}
