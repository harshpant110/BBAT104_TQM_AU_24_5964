// Canonical local development redirect helper.
// Redirects incoming `localhost:<port>` requests to `127.0.0.1:<port>` ONLY
// when the deployment explicitly sets `FRONTEND_ORIGIN` to a loopback
// `http://127.0.0.1[:port]` origin. Hosted production sites (any other
// FRONTEND_ORIGIN or unset) never redirect visitors to 127.0.0.1.

export function localOriginRedirectUrl(
  hostHeader: string | null | undefined,
  pathname: string,
  search: string,
  configuredOrigin: string | undefined,
): string | null {
  if (!hostHeader || !configuredOrigin) return null;
  const firstOrigin = configuredOrigin.split(",")[0]?.trim();
  if (!firstOrigin) return null;

  let canonical: URL;
  try {
    canonical = new URL(firstOrigin);
  } catch {
    return null;
  }

  // Strictly opt-in for local loopback deployments only.
  if (canonical.hostname !== "127.0.0.1" || canonical.protocol !== "http:") {
    return null;
  }

  const normalizedHost = hostHeader.trim().toLowerCase();
  const expectedLocalhostHost = canonical.port
    ? `localhost:${canonical.port}`
    : "localhost";

  if (normalizedHost !== expectedLocalhostHost) {
    return null;
  }

  const safePath = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return new URL(`${safePath}${search}`, canonical.origin).toString();
}
