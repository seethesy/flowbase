import type { Rule } from "eslint";

// Types for the local ESLint plugin, so tests can import it.
export declare const namedElements: string[];
declare const plugin: { rules: { "named-controls": Rule.RuleModule } };
export default plugin;
