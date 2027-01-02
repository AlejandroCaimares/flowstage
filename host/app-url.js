// The address of the app for a path: "#/x", "?a=1", "/route", "page.html" or a full URL. Shared by the workspace and by older versions.

/** Placeholders: {theme} {device} {kind} {variant} {<tweak key>}. */
export function fillPath(s, vars) {
  return String(s).replace(/\{([\w.-]+)\}/g, (all, k) => (vars[k] !== undefined ? encodeURIComponent(String(vars[k])) : all));
}
/** entry: where the app starts; root: the folder "/…" counts from, for an app that Flowstage serves (else the address's own). */
export function appAddress(path, { entry, root }) {
  if (/^https?:\/\//.test(path)) return path;
  const at = new URL(entry);
  if (path.startsWith('#')) { at.hash = path; return at.href; }
  if (path.startsWith('?')) { const [q, hash] = path.split('#'); at.search = q; at.hash = hash ? '#' + hash : ''; return at.href; }
  if (path.startsWith('/')) return (root ? root.slice(0, -1) : at.origin) + path;
  return new URL(path, at).href;
}
