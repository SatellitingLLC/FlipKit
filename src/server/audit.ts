import "server-only";
import { createHash, randomUUID } from "node:crypto";

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,100}$/;

/** Uses a client-supplied request id only when it is simple and bounded; otherwise generates one. */
export function resolveRequestId(request: Request): string {
  const header = request.headers.get("x-request-id")?.trim();
  return header && REQUEST_ID_PATTERN.test(header) ? header : randomUUID();
}

/** Stable non-reversible pseudonymous identifier for audit logs. */
export function hashUserId(userId: string): string {
  return createHash("sha256")
    .update(`flipkit-audit:${userId}`)
    .digest("hex")
    .slice(0, 24);
}

export type AuditEventInput = {
  requestId: string;
  userId?: string | null;
  result: string;
  [key: string]: string | number | boolean | null | undefined;
};

/** Structured, sanitized audit log line: never include secrets, tokens, or raw user ids. */
export function logAuditEvent(event: string, input: AuditEventInput): void {
  const { requestId, userId, result, ...safeFields } = input;
  console.info(
    JSON.stringify({
      audit: true,
      event,
      requestId,
      userIdHash: userId ? hashUserId(userId) : null,
      result,
      timestamp: new Date().toISOString(),
      ...safeFields,
    }),
  );
}
