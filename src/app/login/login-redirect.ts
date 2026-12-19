import { resolveSafeNextUrl } from "@/lib/auth/redirect";

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

/**
 * Resolves the login page's `next` query value to a same-origin path suitable
 * for `router.replace`. Delegates origin/backslash/protocol-relative checks to
 * the shared auth redirect helper, then returns only pathname, search, and hash.
 */
export function resolveLoginNextPath(value: string | null, origin: string): string {
  if (!value || CONTROL_CHARACTERS.test(value)) return "/";
  const resolved = resolveSafeNextUrl(value, origin);
  const target = `${resolved.pathname}${resolved.search}${resolved.hash}`;
  // Normalization can collapse "/..//host" into a protocol-relative "//host" path.
  return target.startsWith("/") && !target.startsWith("//") ? target : "/";
}
