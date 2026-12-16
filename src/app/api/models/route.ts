import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET() {
  const base = process.env.MATH_ORCHESTRATOR_URL ?? "http://127.0.0.1:8080";
  const interpretationEnabled =
    process.env.NODE_ENV !== "production" ||
    process.env.MATH_MODEL_PUBLIC_INTERPRETATION === "true";
  try {
    const response = await fetch(`${base}/api/v1/models`, {
      cache: "no-store",
      signal: AbortSignal.timeout(2500),
    });
    const text = await response.text();
    if (text.length > 4096)
      return NextResponse.json({
        configured: false,
        available: false,
        interpretation_enabled: interpretationEnabled,
        deterministic_mode_available: true,
      });
    return NextResponse.json(
      {
        ...JSON.parse(text),
        available: true,
        interpretation_enabled: interpretationEnabled,
      },
      { status: response.status },
    );
  } catch {
    return NextResponse.json({
      configured: false,
      available: false,
      interpretation_enabled: interpretationEnabled,
      deterministic_mode_available: true,
    });
  }
}
