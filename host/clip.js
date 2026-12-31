// Clip content: whether layers that reach past a screen's frame are cut at its edge, as in Figma.
// The device says how far they reach ("bleed"), the screen whether they are cut ("clip": false shows them).
export const canClip = (ctx, screen) => !!screen && !ctx.static && !ctx.guest && Array.isArray(ctx.manifest.devices?.[screen.device]?.bleed);
export const clips = (screen) => screen?.clip !== false;

export async function setClip(ctx, screen, clip) {
  const r = await fetch('__fs/clip', { method: 'POST', body: JSON.stringify({ screen: screen.id, clip }) }).then((x) => x.json()).catch(() => ({}));
  if (!r.ok) ctx.toast(r.error || 'Could not change Clip content.', 'error');
}

/** The entry for a screen's menus, or nothing when no layer reaches past its frame. */
export const clipItems = (ctx, screen) => canClip(ctx, screen)
  ? [{ value: 'clip', label: clips(screen) ? 'Don’t clip content' : 'Clip content', action: true, run: () => setClip(ctx, screen, !clips(screen)) }] : [];
