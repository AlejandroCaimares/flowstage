import { randomBytes, timingSafeEqual } from 'node:crypto';

export function sameAccessCode(a, b) {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * The board edit code (owner, 2026-12-13: a saved code). It is kept with the project (`saved` / `save`), so the same
 * link works every time the project is shared, until the host turns editing off (the code is deleted) or asks for a
 * new one (the old one stops working at once). `enabled` only creates a first code when none is saved.
 */
export function boardEditAccess(enabled, { now = Date.now, newCode = () => randomBytes(18).toString('base64url'), saved = null, save = () => {} } = {}) {
  let code = typeof saved === 'string' && saved.length >= 16 ? saved : null;
  if (!code && enabled) { code = newCode(); save(code); }
  let attempts = 0, resetAt = 0;
  return {
    code: () => code,
    set(value) {
      const next = value ? code || newCode() : null;
      if (next !== code) { code = next; save(code); }
      return code;
    },
    rotate() { code = newCode(); save(code); return code; },
    has(value) { return !!code && typeof value === 'string' && sameAccessCode(value, code); },
    claim(value) {
      const time = now();
      if (time >= resetAt) { resetAt = time + 60_000; attempts = 0; }
      if (++attempts > 30) return 429;
      return this.has(value) ? 200 : 401;
    },
  };
}
