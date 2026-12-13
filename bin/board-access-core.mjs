import { randomBytes, timingSafeEqual } from 'node:crypto';

export function sameAccessCode(a, b) {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function boardEditAccess(enabled, { now = Date.now, newCode = () => randomBytes(18).toString('base64url') } = {}) {
  let code = enabled ? newCode() : null;
  let attempts = 0, resetAt = 0;
  return {
    code: () => code,
    set(value) { code = value ? code || newCode() : null; return code; },
    has(value) { return !!code && typeof value === 'string' && sameAccessCode(value, code); },
    claim(value) {
      const time = now();
      if (time >= resetAt) { resetAt = time + 60_000; attempts = 0; }
      if (++attempts > 30) return 429;
      return this.has(value) ? 200 : 401;
    },
  };
}
