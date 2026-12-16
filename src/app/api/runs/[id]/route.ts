import { NextResponse } from "next/server";

export const runtime = "nodejs";
type RouteContext = { params: Promise<{ id: string }> };

async function forward(
  request: Request,
  context: RouteContext,
  method: "GET" | "DELETE",
) {
  const { id } = await context.params;
  if (!/^[a-f0-9]{32}$/.test(id))
    return NextResponse.json(
      { error: { message: "invalid run identifier" } },
      { status: 400 },
    );
  const base = process.env.MATH_ORCHESTRATOR_URL ?? "http://127.0.0.1:8080";
  try {
    const response = await fetch(`${base}/api/v1/runs/${id}`, {
      method,
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    if (method === "DELETE" && response.status === 204)
      return new NextResponse(null, { status: 204 });
    const text = await response.text();
    if (text.length > 2 * 1024 * 1024)
      return NextResponse.json(
        { error: { message: "run response is too large" } },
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

export async function GET(request: Request, context: RouteContext) {
  return forward(request, context, "GET");
}
export async function DELETE(request: Request, context: RouteContext) {
  return forward(request, context, "DELETE");
}
