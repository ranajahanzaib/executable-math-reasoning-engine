import { NextResponse } from "next/server";

export const runtime = "nodejs";
type RouteContext = { params: Promise<{ id: string }> };

export async function POST(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  if (!/^[a-f0-9]{32}$/.test(id))
    return NextResponse.json(
      { error: { message: "invalid run identifier" } },
      { status: 400 },
    );
  const base = process.env.MATH_ORCHESTRATOR_URL ?? "http://127.0.0.1:8080";
  try {
    const response = await fetch(`${base}/api/v1/runs/${id}/replay`, {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const text = await response.text();
    if (text.length > 1 << 20)
      return NextResponse.json(
        { error: { message: "replay response is too large" } },
        { status: 502 },
      );
    const headers = new Headers({ "content-type": "application/json" });
    const runID = response.headers.get("x-run-id");
    if (runID) headers.set("x-run-id", runID);
    return new NextResponse(text, { status: response.status, headers });
  } catch {
    return NextResponse.json(
      {
        error: {
          message: "Replay service is unavailable. Start the Go orchestrator.",
        },
      },
      { status: 503 },
    );
  }
}
