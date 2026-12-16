import { NextResponse } from "next/server";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  const { id } = await context.params;
  if (!/^[a-f0-9]{32}$/.test(id))
    return NextResponse.json(
      { error: { message: "invalid benchmark ID" } },
      { status: 400 },
    );
  const base = process.env.MATH_ORCHESTRATOR_URL ?? "http://127.0.0.1:8080";
  try {
    const response = await fetch(`${base}/api/v1/benchmarks/${id}/events`, {
      cache: "no-store",
      signal: request.signal,
      headers: { accept: "text/event-stream" },
    });
    return new NextResponse(response.body, {
      status: response.status,
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        "x-accel-buffering": "no",
      },
    });
  } catch {
    return NextResponse.json(
      {
        error: {
          message:
            "Benchmark event stream is unavailable. Start the Go orchestrator.",
        },
      },
      { status: 503 },
    );
  }
}
