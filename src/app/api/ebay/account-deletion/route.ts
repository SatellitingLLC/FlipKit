import { NextResponse } from "next/server";
import { ValidationError } from "@/lib/errors";
import { logAuditEvent, resolveRequestId } from "@/server/audit";
import { readRequestBodyWithLimit } from "@/server/ai/request-body";
import {
  EBAY_ACCOUNT_DELETION_MAX_BODY_BYTES,
  ebayAccountDeletionNotificationSchema,
  generateEbayAccountDeletionChallengeResponse,
  processEbayAccountDeletionNotification,
  requireEbayAccountDeletionConfig,
  resolveEbayAccountDeletionEndpoint,
  verifyEbayNotificationSignature,
} from "@/server/ebay/account-deletion";
import { jsonError } from "@/server/http";

const BASE_HEADERS = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

function withBaseHeaders(response: Response): Response {
  for (const [name, value] of Object.entries(BASE_HEADERS)) {
    response.headers.set(name, value);
  }
  return response;
}

function jsonResponse(data: unknown, status = 200): Response {
  return NextResponse.json(data, { status, headers: BASE_HEADERS });
}

function errorResponse(error: unknown): Response {
  return withBaseHeaders(jsonError(error));
}

/**
 * eBay Marketplace Account Deletion/Closure Notifications endpoint.
 * GET responds to the developer portal challenge; POST acknowledges signed
 * notifications. This route must remain unauthenticated in src/proxy.ts.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const challengeCode = url.searchParams.get("challenge_code")?.trim();
    if (!challengeCode) {
      throw new ValidationError("challenge_code is required.");
    }
    if (challengeCode.length > 4096) {
      throw new ValidationError("challenge_code is too long.");
    }

    const config = requireEbayAccountDeletionConfig();
    const endpoint = resolveEbayAccountDeletionEndpoint(request, config.endpoint);
    const challengeResponse = generateEbayAccountDeletionChallengeResponse(
      challengeCode,
      config.verificationToken,
      endpoint,
    );
    return jsonResponse({ challengeResponse });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  const requestId = resolveRequestId(request);
  try {
    const bodyBytes = await readRequestBodyWithLimit(
      request,
      EBAY_ACCOUNT_DELETION_MAX_BODY_BYTES,
      "eBay notification payload is too large.",
    );
    const rawBody = new TextDecoder().decode(bodyBytes);
    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      throw new ValidationError("Request body must be valid JSON.");
    }

    const signatureHeader = request.headers.get("x-ebay-signature");
    const signatureValid = await verifyEbayNotificationSignature(
      bodyBytes,
      parsedBody,
      signatureHeader,
    );
    if (!signatureValid) {
      logAuditEvent("ebay.account_deletion", {
        requestId,
        result: "invalid_signature",
      });
      return withBaseHeaders(new Response(null, { status: 412 }));
    }

    const parsedNotification =
      ebayAccountDeletionNotificationSchema.safeParse(parsedBody);
    if (!parsedNotification.success) {
      const first = parsedNotification.error.issues[0];
      const path = first?.path?.length ? `${first.path.join(".")}: ` : "";
      throw new ValidationError(
        `${path}${first?.message ?? "Invalid eBay notification payload."}`,
      );
    }

    const result = processEbayAccountDeletionNotification(parsedNotification.data);
    logAuditEvent("ebay.account_deletion", {
      requestId,
      result: "acknowledged",
      topic: parsedNotification.data.metadata.topic,
      recordsDeleted: result.recordsDeleted,
    });
    return withBaseHeaders(new Response(null, { status: 204 }));
  } catch (error) {
    return errorResponse(error);
  }
}
