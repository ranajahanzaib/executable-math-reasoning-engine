import { NextResponse } from "next/server";

export const runtime = "nodejs";
type RouteContext = { params: Promise<{ id: string }> };

async function forward(path: string) {
  const base = process.env.MATH_ORCHESTRATOR_URL ?? "http://127.0.0.1:8080";
  try {
    const response = await fetch(`${base}${path}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    const text = await response.text();
    if (text.length > 8 * 1024 * 1024)
      return NextResponse.json(
        { error: { message: "dataset response is too large" } },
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
          message: "Dataset data is unavailable. Start the Go orchestrator.",
        },
      },
      { status: 503 },
    );
  }
}

export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  if (!/^[a-z0-9_-]{1,32}$/.test(id))
    return NextResponse.json(
      { error: { message: "invalid dataset identifier" } },
      { status: 400 },
    );
  return forward(`/api/v1/datasets/${id}`);
}
