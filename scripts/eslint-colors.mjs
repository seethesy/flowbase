// ESLint rules for app colours. Every colour the app draws is a
// token from src/styles/tokens.css, so dark mode can swap them in one place.
//   flowbase/no-raw-color: a hex, rgb()/hsl() or named colour in a stylesheet.
//     Skips `@media print` and `@page` (printing is always on paper). The
//     document renderers and tokens.css itself are ignored in eslint.config.js.
//   flowbase/no-inline-color: a colour literal in a component's style={{ }}.
// Runs on CSS through @eslint/css, and on TSX.

const named = [
  "white", "black", "red", "green", "blue", "yellow", "orange", "purple", "pink", "gray", "grey", "silver", "cyan",
  "magenta", "navy", "teal", "maroon", "olive", "lime", "aqua", "fuchsia", "brown", "gold", "indigo", "violet",
];
const literal = new RegExp(`#[0-9a-f]{3,8}(?![\\w-])|\\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\\(|(?<![\\w-])(?:${named.join("|")})(?![\\w-])`, "i");

// The colour literal in a declaration's value, if any; quoted strings and url()
// are not colours.
export function colorLiteral(value) {
  const bare = value.replace(/"[^"]*"|'[^']*'/g, "\"\"").replace(/url\([^)]*\)/gi, "url()");
  return literal.exec(bare)?.[0] ?? null;
}

const inPrint = (sourceCode, node) => sourceCode.getAncestors(node).some((at) => at.type === "Atrule"
  && (at.name.toLowerCase() === "page" || (at.name.toLowerCase() === "media" && at.prelude && /\bprint\b/i.test(sourceCode.getText(at.prelude)))));

const colorKeys = new Set(["color", "background", "backgroundColor", "borderColor", "border", "outline", "outlineColor", "fill", "stroke", "boxShadow", "textShadow", "caretColor", "textDecorationColor"]);

export default {
  rules: {
    "no-raw-color": {
      meta: {
        type: "problem",
        docs: { description: "Colours in a stylesheet are tokens from src/styles/tokens.css" },
        messages: { raw: "Use a colour token from src/styles/tokens.css, e.g. var(--text), instead of {{value}} (add a purpose-named token with a light and a dark value if none fits)." },
        schema: [],
      },
      create(context) {
        return {
          Declaration(node) {
            const found = colorLiteral(context.sourceCode.getText(node.value));
            if (!found) return;
            if (inPrint(context.sourceCode, node)) return;
            context.report({ node, messageId: "raw", data: { value: found } });
          },
        };
      },
    },
    "no-inline-color": {
      meta: {
        type: "problem",
        docs: { description: "Inline style colours are tokens from src/styles/tokens.css" },
        messages: { raw: "Use var(--token) from src/styles/tokens.css instead of the colour {{value}} in an inline style." },
        schema: [],
      },
      create(context) {
        return {
          "JSXAttribute[name.name='style'] Property"(node) {
            const key = node.key.type === "Identifier" ? node.key.name : node.key.value;
            if (!colorKeys.has(key)) return;
            const value = node.value.type === "Literal" ? node.value.value
              : node.value.type === "TemplateLiteral" ? node.value.quasis.map((q) => q.value.raw).join("") : null;
            if (typeof value !== "string") return;
            const found = colorLiteral(value);
            if (found) context.report({ node, messageId: "raw", data: { value: found } });
          },
        };
      },
    },
  },
};
