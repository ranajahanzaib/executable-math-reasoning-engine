import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
const base = () => process.env.MATH_ORCHESTRATOR_URL ?? "http://127.0.0.1:8080";
const maxBodyBytes = 16 * 1024 * 1024;

async function readBoundedBody(request: NextRequest): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > maxBodyBytes) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBodyBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}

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
      { error: { message: "invalid benchmark pagination" } },
      { status: 400 },
    );
  }
  try {
    const response = await fetch(
      `${base()}/api/v1/benchmarks?limit=${limit}&offset=${offset}`,
      { cache: "no-store", signal: AbortSignal.timeout(3000) },
    );
    const text = await response.text();
    if (text.length > 2 * 1024 * 1024)
      return NextResponse.json(
        { error: { message: "benchmark listing is too large" } },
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

export async function POST(request: NextRequest) {
  let body: string | null;
  try {
    body = await readBoundedBody(request);
  } catch {
    body = null;
  }
  if (body === null)
    return NextResponse.json(
      {
        error: {
          message: "benchmark request exceeds 16 MiB or could not be read",
        },
      },
      { status: 413 },
    );
  try {
    const headers = new Headers({ "content-type": "application/json" });
    const idempotencyKey = request.headers.get("idempotency-key");
    if (idempotencyKey) headers.set("idempotency-key", idempotencyKey);
    const response = await fetch(`${base()}/api/v1/benchmarks`, {
      method: "POST",
      headers,
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    const text = await response.text();
    if (text.length > 2 * 1024 * 1024)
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
