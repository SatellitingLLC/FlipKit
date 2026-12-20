/**
 * Resolves the post-auth `next` parameter to a same-origin URL. Rejects
 * protocol-relative paths, backslash-normalized paths, control characters,
 * absolute URLs, and anything that normalizes off the application origin.
 */
export function safeNextPath(value: string | null): string {
  if (!value) return "/";
  const candidate = value.trim();
  if (!candidate.startsWith("/") || candidate.startsWith("//")) return "/";
  if (candidate.includes("\\") || /[\u0000-\u001f\u007f]/.test(candidate)) return "/";
  return candidate;
}

export function resolveSafeNextUrl(value: string | null, origin: string): URL {
  const base = new URL(origin);
  const fallback = new URL("/", base);
  try {
    const resolved = new URL(safeNextPath(value), base);
    return resolved.origin === base.origin ? resolved : fallback;
  } catch {
    return fallback;
  }
}
