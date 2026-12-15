// ESLint rule flowbase/no-raw-z-index: a stylesheet's z-index is a
// layer token from src/styles/tokens.css (`var(--z-…)`) or auto,
// never a raw number, so layers can't fight. tokens.css itself is ignored in
// eslint.config.js. Runs on CSS through @eslint/css.

const allowed = /^(?:auto|inherit|initial|unset|revert|var\(--z-[a-z0-9-]+\))$/;

export default {
  rules: {
    "no-raw-z-index": {
      meta: {
        type: "problem",
        docs: { description: "z-index must be a --z-* token from src/styles/tokens.css" },
        messages: { raw: "Use a layer token such as var(--z-popover) from src/styles/tokens.css instead of z-index: {{value}}." },
        schema: [],
      },
      create(context) {
        return {
          Declaration(node) {
            if (node.property.toLowerCase() !== "z-index") return;
            const value = context.sourceCode.getText(node.value).replace(/\s*!important\s*$/i, "").trim();
            if (!allowed.test(value)) context.report({ node, messageId: "raw", data: { value } });
          },
        };
      },
    },
  },
};
