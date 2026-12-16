import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
const maxRequestBytes = 16 * 1024;
const maxResponseBytes = 1 << 20;

async function readLimited(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<Uint8Array> {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error("body exceeds size limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

export async function POST(request: NextRequest) {
  let body: { expression?: unknown };
  try {
    body = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        await readLimited(request.body, maxRequestBytes),
      ),
    );
  } catch {
    return NextResponse.json(
      { error: { message: "request must contain valid JSON under 16 KiB" } },
      { status: 400 },
    );
  }
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some((key) => key !== "expression") ||
    typeof body.expression !== "string" ||
    !body.expression.trim() ||
    new TextEncoder().encode(body.expression).byteLength > 4096
  ) {
    return NextResponse.json(
      { error: { message: "expression must contain 1 to 4096 UTF-8 bytes" } },
      { status: 400 },
    );
  }

  const base = process.env.MATH_ORCHESTRATOR_URL ?? "http://127.0.0.1:8080";
  try {
    const upstream = await fetch(`${base}/api/v1/problems`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expression: body.expression }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const bytes = await readLimited(upstream.body, maxResponseBytes);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const headers = new Headers({ "content-type": "application/json" });
    for (const name of ["x-run-id", "x-run-persistence", "x-request-id"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new NextResponse(text, { status: upstream.status, headers });
  } catch {
    return NextResponse.json(
      {
        error: {
          message:
            "Execution service is unavailable or returned an oversized response.",
        },
      },
      { status: 502 },
    );
  }
}
