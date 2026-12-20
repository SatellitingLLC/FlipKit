export class AppError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(
    message: string,
    options?: { code?: string; status?: number; cause?: unknown },
  ) {
    super(message, { cause: options?.cause });
    this.name = new.target.name;
    this.code = options?.code ?? "APP_ERROR";
    this.status = options?.status ?? 500;
  }
}

export class ProviderNotConfiguredError extends AppError {
  constructor(message: string) {
    super(message, { code: "PROVIDER_NOT_CONFIGURED", status: 503 });
  }
}

export class ProviderRequestError extends AppError {
  constructor(message: string, status = 502, cause?: unknown) {
    super(message, { code: "PROVIDER_REQUEST_FAILED", status, cause });
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super(message, { code: "VALIDATION_ERROR", status: 400 });
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Sign in to continue.") {
    super(message, { code: "UNAUTHORIZED", status: 401 });
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to perform this action.") {
    super(message, { code: "FORBIDDEN", status: 403 });
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Not found.") {
    super(message, { code: "NOT_FOUND", status: 404 });
  }
}

export class RateLimitError extends AppError {
  readonly retryAfterSeconds: number;

  constructor(
    retryAfterSeconds: number,
    message = "Too many requests. Try again later.",
  ) {
    super(message, { code: "RATE_LIMITED", status: 429 });
    this.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterSeconds));
  }
}

export function errorMessage(error: unknown, fallback = "Something went wrong."): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  return fallback;
}
