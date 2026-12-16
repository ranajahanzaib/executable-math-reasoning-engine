import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

const maxRequestBytes = 16 * 1024;
const maxResponseBytes = 128 * 1024;

async function readLimited(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
  label: string,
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
        throw new Error(label);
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
  const enabled =
    process.env.NODE_ENV !== "production" ||
    process.env.MATH_MODEL_PUBLIC_INTERPRETATION === "true";
  if (!enabled) {
    return NextResponse.json(
      {
        error: {
          message:
            "Provider-backed interpretation is disabled in production unless explicitly enabled.",
        },
      },
      { status: 403 },
    );
  }

  let payload: unknown;
  try {
    const raw = await readLimited(
      request.body,
      maxRequestBytes,
      "request body exceeds 16 KiB",
    );
    payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch (cause) {
    const message =
      cause instanceof Error && cause.message.includes("16 KiB")
        ? cause.message
        : "request must contain valid JSON";
    return NextResponse.json(
      { error: { message } },
      { status: message.includes("16 KiB") ? 413 : 400 },
    );
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return NextResponse.json(
      { error: { message: "request must be a JSON object" } },
      { status: 400 },
    );
  }
  const input = payload as Record<string, unknown>;
  const sourceBytes =
    typeof input.source_text === "string"
      ? new TextEncoder().encode(input.source_text).byteLength
      : 0;
  if (
    typeof input.source_text !== "string" ||
    sourceBytes < 1 ||
    sourceBytes > 4096
  ) {
    return NextResponse.json(
      { error: { message: "source_text must contain 1 to 4096 UTF-8 bytes" } },
      { status: 400 },
    );
  }
  if (
    Object.keys(input).some(
      (key) => key !== "source_text" && key !== "repair_attempts",
    )
  ) {
    return NextResponse.json(
      { error: { message: "request contains an unknown field" } },
      { status: 400 },
    );
  }
  if (
    input.repair_attempts !== undefined &&
    (!Number.isInteger(input.repair_attempts) ||
      Number(input.repair_attempts) < 0 ||
      Number(input.repair_attempts) > 1)
  ) {
    return NextResponse.json(
      { error: { message: "repair_attempts must be between 0 and 1" } },
      { status: 400 },
    );
  }

  const base = process.env.MATH_ORCHESTRATOR_URL ?? "http://127.0.0.1:8080";
  let upstream: Response;
  try {
    upstream = await fetch(`${base}/api/v1/problems/interpret`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      cache: "no-store",
      signal: AbortSignal.timeout(36_000),
    });
  } catch {
    return NextResponse.json(
      {
        error: {
          message:
            "Interpretation service is unavailable. Start the Go orchestrator and Rust engine.",
        },
      },
      { status: 502 },
    );
  }

  let bytes: Uint8Array;
  try {
    bytes = await readLimited(
      upstream.body,
      maxResponseBytes,
      "response exceeded 128 KiB",
    );
  } catch {
    return NextResponse.json(
      {
        error: {
          message: "Interpretation service response exceeded its size limit",
        },
      },
      { status: 502 },
    );
  }
  try {
    return NextResponse.json(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
      { status: upstream.status },
    );
  } catch {
    return NextResponse.json(
      { error: { message: "Interpretation service returned invalid JSON" } },
      { status: 502 },
    );
  }
}
