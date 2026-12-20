import "server-only";
import type { ZodType } from "zod";
import { AppError, ValidationError } from "@/lib/errors";

export function payloadTooLargeError(message: string): AppError {
  return new AppError(message, { code: "PAYLOAD_TOO_LARGE", status: 413 });
}

/**
 * Reads a request body while enforcing a hard byte budget. Checks Content-Length
 * early and also guards streamed/chunked bodies that omit or misreport it.
 */
export async function readRequestBodyWithLimit(
  request: Request,
  maxBytes: number,
  tooLargeMessage: string,
): Promise<Uint8Array> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const declaredBytes = Number(declared);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      throw payloadTooLargeError(tooLargeMessage);
    }
  }

  const body = request.body;
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw payloadTooLargeError(tooLargeMessage);
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // The reader may already be released after cancellation.
    }
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

export async function parseJsonBodyWithLimit<T>(
  request: Request,
  schema: ZodType<T>,
  options: { maxBytes: number; tooLargeMessage: string },
): Promise<T> {
  const bytes = await readRequestBodyWithLimit(
    request,
    options.maxBytes,
    options.tooLargeMessage,
  );
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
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
