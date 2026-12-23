// Whether the app moves. Two things turn motion off, with the same effect
// everywhere: the device's reduce motion setting, and the person's Animations
// switch, which is data-motion="off" on <html> (public/theme.js before the
// first paint, animation-setting.ts in the app). Code that animates or scrolls
// smoothly asks reduceMotion(); CSS answers both in globals.css, loading.css
// and entrance.css.
const REDUCE = "(prefers-reduced-motion: reduce)";
const deviceQuery = () => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(REDUCE) : null);

export const deviceReducesMotion = () => deviceQuery()?.matches ?? false;
export function onDeviceMotionChange(listener: () => void): () => void {
  const query = deviceQuery();
  query?.addEventListener?.("change", listener);
  return () => query?.removeEventListener?.("change", listener);
}

export const reduceMotion = () =>
  (typeof document !== "undefined" && document.documentElement.dataset.motion === "off") || deviceReducesMotion();
// For scrollIntoView and scrollTo: a jump when motion is off.
export const scrollMotion = (): ScrollBehavior => (reduceMotion() ? "auto" : "smooth");

// The switch's own mark on <html>.
export function markAnimations(on: boolean) {
  if (on) delete document.documentElement.dataset.motion;
  else document.documentElement.dataset.motion = "off";
}
