import "server-only";
import { NextResponse } from "next/server";
import type { ZodType } from "zod";
import { AppError, RateLimitError, ValidationError } from "@/lib/errors";

export async function parseJsonBody<T>(request: Request, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new ValidationError("Request body must be valid JSON.");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const path = first?.path?.length ? `${first.path.join(".")}: ` : "";
    throw new ValidationError(`${path}${first?.message ?? "Invalid request."}`);
  }
  return parsed.data;
}

function retryAfterHeader(error: AppError): string | null {
  if (error instanceof RateLimitError) return String(error.retryAfterSeconds);
  if (error.status !== 429) return null;
  const raw = (error as { retryAfter?: unknown }).retryAfter;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return String(Math.ceil(raw));
  }
  if (typeof raw === "string") {
    const safe = raw
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim()
      .slice(0, 64);
    return safe.length > 0 ? safe : null;
  }
  return null;
}

export function jsonError(error: unknown): NextResponse {
  if (error instanceof AppError) {
    const headers: Record<string, string> = {};
    const retryAfter = retryAfterHeader(error);
    if (retryAfter) headers["Retry-After"] = retryAfter;
    return NextResponse.json(
      { error: { code: error.code, message: error.message } },
      { status: error.status, headers },
    );
  }
  if (process.env.NODE_ENV !== "test") {
    console.error(
      "[flipkit] Unhandled API error:",
      error instanceof Error ? error.message : error,
    );
  }
  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Something went wrong. Please try again.",
      },
    },
    { status: 500 },
  );
}

export function jsonOk<T>(data: T, init?: ResponseInit): NextResponse {
  return NextResponse.json(data, {
    ...init,
    headers: { "Cache-Control": "no-store", ...(init?.headers ?? {}) },
  });
}
