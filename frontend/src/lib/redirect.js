// N'accepte qu'un chemin interne ("/events"), jamais "//site.com" ni "https://site.com"
export function safeRedirect(value, fallback) {
  return typeof value === 'string' && /^\/(?![/\\])/.test(value) ? value : fallback;
}
