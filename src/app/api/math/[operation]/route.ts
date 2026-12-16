import { NextRequest, NextResponse } from "next/server";

const endpoints: Record<string, string> = {
  solve: "/api/v1/solve",
  verify: "/api/v1/verify",
  compare: "/api/v1/compare",
  "verify-steps": "/api/v1/verify-steps",
  "verify-equation-steps": "/api/v1/verify-equation-steps",
  "execute-plan": "/api/v1/plans/execute",
};

async function readLimited(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<string> {
  if (!body) return "";
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error("Body exceeds limit");
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ operation: string }> },
) {
  const { operation } = await context.params;
  const endpoint = Object.hasOwn(endpoints, operation)
    ? endpoints[operation]
    : undefined;
  if (!endpoint)
    return NextResponse.json(
      { error: { message: "Unknown math operation." } },
      { status: 404 },
    );
  let body: string;
  try {
    body = await readLimited(request.body, 16 * 1024);
    const parsed: unknown = JSON.parse(body);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("Invalid request");
  } catch {
    return NextResponse.json(
      { error: { message: "Provide a JSON object under 16 KiB." } },
      { status: 400 },
    );
  }
  const base = process.env.MATH_ORCHESTRATOR_URL ?? "http://127.0.0.1:8080";
  try {
    const upstream = await fetch(base + endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const text = await readLimited(upstream.body, 1024 * 1024);
    const headers = new Headers({ "content-type": "application/json" });
    for (const name of ["x-run-id", "x-run-persistence", "x-request-id"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new NextResponse(text, { status: upstream.status, headers });
  } catch {
    return NextResponse.json(
      { error: { message: "Math service unavailable." } },
      { status: 502 },
    );
  }
}
