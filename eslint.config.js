import js from "@eslint/js";
import ts from "typescript-eslint";
import hooks from "eslint-plugin-react-hooks";
import globals from "globals";
import css from "@eslint/css";
import liveCopy from "./scripts/eslint-live-copy.mjs";
import zIndex from "./scripts/eslint-z-index.mjs";
import colors from "./scripts/eslint-colors.mjs";
import usage from "./scripts/eslint-usage.mjs";
import disableReason from "./scripts/eslint-disable-reason.mjs";
import caughtErrors from "./scripts/eslint-caught-errors.mjs";
import playwright from "eslint-plugin-playwright";
import vitest from "@vitest/eslint-plugin";
// What asserts for a test besides `expect`: a helper whose name starts with
// "expect" (expectNoCrowding, expectCentered), and in the database tests a
// signed-in request, which checks the status it is told to expect
// (`as("lee")(path, 403)`, `sam.send("POST", path, body, 403)`).
const E2E_ASSERTIONS = { assertFunctionPatterns: ["^expect[A-Z]"] };
const VITEST_ASSERTIONS = { assertFunctionNames: ["expect*", "as", "*.send"] };
const noBrowserConfirm = ["window", "globalThis"].map((object) => ({ object, property: "confirm", message: "Use confirmDialog instead of the browser's confirm()." }));
const noDirectCacheWrite = ["setQueryData", "setQueriesData"].map((property) => ({
  property,
  message: "A load that began earlier could undo this. Use useResource's replace or update, showSaved from src/app/saved-value.ts, or optimistic from src/app/optimistic.ts for a value shown before its save.",
}));

export default ts.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  // A disable comment that no longer silences anything fails the lint, and
  // one that does says why (scripts/eslint-disable-reason.mjs).
  { linterOptions: { reportUnusedDisableDirectives: "error" } },
  {
    files: ["**/*.{js,mjs,cjs,ts,tsx,mts,cts}"],
    plugins: { "flowbase-comments": disableReason },
    rules: { "flowbase-comments/disable-reason": "error" },
  },
  // The JS and TS rules apply to code only; stylesheets get the CSS block below.
  ...[js.configs.recommended, ...ts.configs.recommended].map((config) => ({ files: ["**/*.{js,mjs,cjs,ts,tsx,mts,cts}"], ...config })),
  {
    files: ["scripts/*.mjs"],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    plugins: { "react-hooks": hooks },
    rules: { "react-hooks/rules-of-hooks": "error", "react-hooks/exhaustive-deps": "warn" },
  },
  {
    // A function that grows far beyond the rest: a new card, dialog or
    // calculation gets a function of its own (docs/agents-workflow.md §4.3). A
    // file that was already larger holds its own number, with the reason, in a
    // comment at its top; there is no list of exceptions here.
    files: ["src/**/*.{ts,tsx}", "worker/**/*.ts", "shared/**/*.ts"],
    rules: { complexity: ["error", 60] },
  },
  {
    // Long lists of routes in worker/ are harmless, so lines count in src/ only.
    files: ["src/**/*.{ts,tsx}"],
    rules: { "max-lines-per-function": ["error", 400] },
  },
  {
    // Confirmations use the shared Dialog (confirmDialog),
    // never the browser's confirm(), which can't be styled, layered or tested.
    // A saved value goes into the query cache through one function, so a load
    // that began before the save can't undo it (src/app/saved-value.ts).
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-globals": ["error", { name: "confirm", message: "Use confirmDialog instead of the browser's confirm()." }],
      "no-restricted-properties": ["error", ...noBrowserConfirm, ...noDirectCacheWrite],
    },
  },
  {
    // The two that write to the query cache.
    files: ["src/app/saved-value.ts", "src/app/optimistic.ts"],
    rules: { "no-restricted-properties": ["error", ...noBrowserConfirm] },
  },
  {
    // Pages are opened with the app's own navigate, which drops the router's
    // promise in one place (src/app/use-navigate.ts).
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/app/use-navigate.ts"],
    rules: {
      "no-restricted-imports": ["error", { paths: [{ name: "react-router-dom", importNames: ["useNavigate"], message: "Use useNavigate from src/app/use-navigate.ts." }] }],
    },
  },
  {
    // A caught error is described by worker/errors.ts wherever it is logged,
    // stored or sent (scripts/eslint-caught-errors.mjs).
    files: ["worker/**/*.ts"],
    ignores: ["worker/errors.ts"],
    plugins: { "flowbase-errors": caughtErrors },
    rules: { "flowbase-errors/no-caught-error-text": "error" },
  },
  {
    // Every z-index in a stylesheet is a layer token.
    files: ["src/**/*.css"],
    ignores: ["src/styles/tokens.css"],
    language: "css/css",
    languageOptions: { tolerant: true },
    plugins: { css, flowbase: zIndex },
    rules: { "flowbase/no-raw-z-index": "error" },
  },
  {
    // Every colour in a stylesheet is a token from tokens.css, so dark
    // mode swaps them in one place. The document renderers draw paper and keep
    // their own colours; printing (@media print, @page) is always on paper.
    files: ["src/**/*.css"],
    ignores: ["src/styles/tokens.css", "src/features/documents/render/**"],
    language: "css/css",
    languageOptions: { tolerant: true },
    plugins: { css, "flowbase-colors": colors },
    rules: { "flowbase-colors/no-raw-color": "error" },
  },
  {
    // No colour literal in a component's inline style either.
    files: ["src/**/*.tsx"],
    ignores: ["src/features/documents/render/**"],
    plugins: { "flowbase-colors": colors },
    rules: { "flowbase-colors/no-inline-color": "error" },
  },
  {
    // App usage analytics' recording names: only on buttons and links, only
    // fixed names.
    files: ["src/**/*.tsx"],
    plugins: { "flowbase-usage": usage },
    rules: { "flowbase-usage/named-controls": "error" },
  },
  {
    // Every checkbox is a RoundCheck and every dropdown a Dropdown.
    files: ["src/**/*.tsx"],
    ignores: ["src/components/ui/round-check.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXOpeningElement[name.name='input'] > JSXAttribute[name.name='type'][value.value='checkbox']",
          message: "Use RoundCheck from src/components/ui/round-check.tsx instead of a raw checkbox.",
        },
        {
          // Every dropdown is the shared Dropdown.
          selector: "JSXOpeningElement[name.name='select']",
          message: "Use Dropdown from src/components/ui/Dropdown.tsx instead of a native select.",
        },
      ],
    },
  },
  {
    // Browser tests: what makes a test fail now and then, or pass without
    // checking anything. Skipped tests, conditions without an assertion in
    // them and `expect` in helper files are intended here and stay allowed.
    files: ["tests/e2e/**/*.ts"],
    plugins: { playwright },
    rules: {
      // An assertion nobody waits for. (A press or a fill nobody waits for is a
      // floating promise, which the typed lint reports: .oxlintrc.json.)
      "playwright/missing-playwright-await": "error",
      "playwright/no-wait-for-timeout": "error",
      "playwright/no-networkidle": "error",
      "playwright/no-force-option": "error",
      "playwright/prefer-web-first-assertions": "error",
      "playwright/no-conditional-expect": "error",
      "playwright/no-focused-test": "error",
      "playwright/expect-expect": ["error", E2E_ASSERTIONS],
    },
  },
  {
    // The three Vitest suites: an assertion nobody waits for, one that may
    // never run, a focused test, a test that asserts nothing.
    files: ["tests/**/*.test.{ts,tsx}"],
    plugins: { vitest },
    rules: {
      // The second argument is the message a failure shows.
      "vitest/valid-expect": ["error", { maxArgs: 2 }],
      "vitest/no-conditional-expect": "error",
      "vitest/no-focused-tests": "error",
      "vitest/expect-expect": ["error", VITEST_ASSERTIONS],
    },
  },
  {
    // A browser test measures a box inside a retry. `expect.poll` ends at the
    // first error, and `boundingBox()` answers nothing while an element is
    // redrawn, so `(await x.boundingBox())!` inside it fails now and then.
    files: ["tests/e2e/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.object.name='expect'][callee.property.name='poll'] TSNonNullExpression > AwaitExpression > CallExpression[callee.property.name='boundingBox']",
          message: "expect.poll stops at the first missing box. Measure inside a retry instead, `await expect(async () => { const box = (await x.boundingBox())!; expect(box.y)...; }).toPass({ timeout: 5_000 })`, or measure with boxOf from tests/e2e/box.ts.",
        },
      ],
    },
  },
  {
    // Screen wording is editable live: wrap it in <T>, or useCopy for a
    // placeholder (docs/live-text-editing.md). Print documents are out
    // of scope.
    files: ["src/features/**/*.tsx", "src/components/**/*.tsx"],
    ignores: [
      "src/components/print/**",
      "src/features/beo/print-sample.tsx",
      "src/features/beo/offline-beos.tsx",
    ],
    plugins: { "live-copy": liveCopy },
    rules: { "live-copy/no-literal-text": "error" },
  },
);
