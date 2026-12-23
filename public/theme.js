/* global document, localStorage, matchMedia */

// Light, Dark or Match my device, painted before anything loads so
// the page never flashes light first. The person's choice is remembered in
// this browser by src/app/appearance.ts; this repeats resolveTheme from
// shared/appearance.ts (tests/core/appearance.test.ts keeps them in step).
// A separate file, not an inline script: the Content-Security-Policy allows
// scripts from this site only.
(function () {
  try {
    var appearance = localStorage.getItem("flowbase.appearance");
    var deviceDark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
    if (appearance === "dark" || (appearance === "system" && deviceDark)) document.documentElement.dataset.theme = "dark";
  } catch {
    // No storage (private browsing): Light.
  }
  // The person's Animations switch, turned off: nothing on the page moves, the
  // opening screen included (src/app/motion.ts, src/app/animation-setting.ts).
  try {
    if (localStorage.getItem("flowbase.animations") === "off") document.documentElement.dataset.motion = "off";
  } catch {
    // No storage: animations stay on.
  }
})();
