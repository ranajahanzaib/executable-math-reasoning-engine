import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  if (!/^[a-z0-9_-]{1,32}$/.test(id))
    return NextResponse.json(
      { error: { message: "invalid dataset identifier" } },
      { status: 400 },
    );
  const search = new URLSearchParams();
  for (const key of ["limit", "offset", "q", "split", "category"]) {
    const value = request.nextUrl.searchParams.get(key);
    if (value !== null) search.set(key, value);
  }
  const base = process.env.MATH_ORCHESTRATOR_URL ?? "http://127.0.0.1:8080";
  try {
    const response = await fetch(
      `${base}/api/v1/datasets/${id}/problems?${search}`,
      { cache: "no-store", signal: AbortSignal.timeout(12_000) },
    );
    const text = await response.text();
    if (text.length > 8 * 1024 * 1024)
      return NextResponse.json(
        {
          error: { message: "dataset page is too large; reduce the page size" },
        },
        { status: 413 },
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
            "Dataset records are unavailable. Start the Go orchestrator.",
        },
      },
      { status: 503 },
    );
  }
}
