// React helpers for the Flowstage bridge. All of them are no-ops outside Flowstage.
import { useEffect, useState, useSyncExternalStore } from 'react';

const fs = () => window.Flowstage;

/** The current value of a tweak; re-renders when it changes in the Tweaks panel or a flow. */
export function useTweak(key, fallback) {
  const [v, set] = useState(() => fs()?.tweaks?.[key] ?? fallback);
  useEffect(() => fs()?.onTweak((k, val) => { if (k === key) set(val); }), [key]);
  return v;
}

/** Register a command a flow step or a Tweaks button can run: { "cmd": name }. */
export function useCommand(name, fn) {
  useEffect(() => fs()?.command(name, fn), [name, fn]);
}

/** How to put the app back at its start without a reload (makes flow jumps instant). */
export function useReset(fn) {
  useEffect(() => fs()?.onReset(fn), [fn]);
}

/** Hash route, e.g. "#/detail/3" → ["detail", "3"]. Every state reachable by URL. */
export function useHashRoute() {
  const hash = useSyncExternalStore((cb) => { addEventListener('hashchange', cb); return () => removeEventListener('hashchange', cb); }, () => location.hash);
  return hash.replace(/^#\/?/, '').split('?')[0].split('/');
}

/** Tell the host what the app is showing (shown above the device). */
export const reportState = (label) => fs()?.state(label);
