import "server-only";
import { NextResponse } from "next/server";
import type { ZodType } from "zod";
import { getAppMode } from "@/lib/config/server";
import { AppError, ValidationError } from "@/lib/errors";
import { requireServerUser } from "@/lib/supabase/server";

/** Authenticates connected-mode requests; local mode has no server-side user. */
export async function requireConnectedUserIfNeeded() {
  if (getAppMode() !== "connected") return null;
  return requireServerUser();
}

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

export function jsonError(error: unknown): NextResponse {
  if (error instanceof AppError) {
    return NextResponse.json(
      { error: { code: error.code, message: error.message } },
      { status: error.status },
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
