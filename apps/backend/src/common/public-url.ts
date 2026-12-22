/** Public base URL for links sent to people. A caller-supplied origin is only honoured if it is in CORS_ORIGIN. */
export function publicBaseUrl(requestOrigin?: string): string {
  const allowed = (process.env.CORS_ORIGIN ?? 'http://127.0.0.1:1995')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
  const fixed = process.env.PUBLIC_BASE_URL?.trim().replace(/\/$/, '');
  const o = requestOrigin?.replace(/\/$/, '');
  if (o && allowed.includes(o)) return o;
  return fixed || allowed[0];
}
