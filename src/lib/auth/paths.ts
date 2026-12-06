const PUBLIC = ["/preview", "/login", "/signup", "/auth/callback", "/book", "/api/inbound"];
export const isPublicPath = (p: string) => PUBLIC.some((x) => p === x || p.startsWith(x + "/"));

/** Only allow same-origin relative redirects (prevents open redirect). */
export function safeNext(next: string | null | undefined, fallback = "/overview") {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  return next;
}
