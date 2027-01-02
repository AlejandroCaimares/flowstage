// What an app shows, beside its picture: for two versions to be compared in words (bin/version-details.mjs). Only where __fsLook is set,
// in the server of an older version (bin/cdp.mjs). null when the app has no bridge, or an old one.
export async function lookAt(f) {
  const seen = window.__fsLook && f.bridge ? await f.rpc('look', {}, 8000).catch(() => null) : null;
  return seen?.tree ? seen : null;
}
