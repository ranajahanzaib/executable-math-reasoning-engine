import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET(_request: NextRequest) {
  const base = process.env.MATH_ORCHESTRATOR_URL ?? "http://127.0.0.1:8080";
  try {
    const response = await fetch(`${base}/api/v1/datasets`, {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    const text = await response.text();
    if (text.length > 256 * 1024)
      return NextResponse.json(
        { error: { message: "dataset catalog response is too large" } },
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
          message: "Dataset catalog is unavailable. Start the Go orchestrator.",
        },
      },
      { status: 503 },
    );
  }
}
