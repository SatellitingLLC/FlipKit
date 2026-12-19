export const LOCAL_USER_ID = "local-owner";

export function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  // Fallback for older runtimes in tests.
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function generateSku(id: string): string {
  // Retain the full UUID so SKUs stay unique (six hex chars collide quickly at scale).
  return `FK-${id.replace(/-/g, "").toUpperCase()}`;
}
