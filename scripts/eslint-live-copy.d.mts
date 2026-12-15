import type { Rule } from "eslint";

// Types for the local ESLint plugin, so tests can import it.
declare const plugin: { rules: { "no-literal-text": Rule.RuleModule } };
export default plugin;
