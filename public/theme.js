/* global document, localStorage, matchMedia */

// Match my device, Light or Dark, painted before anything loads so the page
// never flashes the wrong mode first. The person's choice is remembered in
// this browser by src/app/appearance.ts; with nothing remembered (a new
// browser, the sign-in page) the device's light or dark setting decides. This
// repeats rememberedAppearance and resolveTheme from shared/appearance.ts
// (tests/core/appearance.test.ts keeps them in step).
// A separate file, not an inline script: the Content-Security-Policy allows
// scripts from this site only.
(function () {
  var appearance = null;
  try {
    appearance = localStorage.getItem("flowbase.appearance.choice");
    // The earlier key: only its Dark was surely a choice.
    if (appearance === null && localStorage.getItem("flowbase.appearance") === "dark") appearance = "dark";
  } catch {
    // No storage (private browsing): nothing remembered, so the device decides.
  }
  try {
    var deviceDark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
    if (appearance === "dark" || (appearance !== "light" && deviceDark)) document.documentElement.dataset.theme = "dark";
  } catch {
    // A browser that can't say: Light.
  }
  // The person's Animations switch, turned off: nothing on the page moves, the
  // opening screen included (src/app/motion.ts, src/app/animation-setting.ts).
  try {
    if (localStorage.getItem("flowbase.animations") === "off") document.documentElement.dataset.motion = "off";
  } catch {
    // No storage: animations stay on.
  }
})();
