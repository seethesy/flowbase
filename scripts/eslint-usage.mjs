// ESLint rule for App usage analytics' recording names.
//   flowbase-usage/named-controls: data-usage goes only on a button or a link
//     (button, a, Button, Link, NavLink), and its value is a fixed name
//     written in the code: a string, or a component's own `usage` prop
//     (typed UsageControl). Never on an input, a text area, an editor or
//     anything that shows a record's content, and never a value from the
//     data. tests/core/usage-lint.test.ts checks every written name is in
//     usageControlLabels (shared/app-usage.ts).

export const namedElements = ["button", "a", "Button", "Link", "NavLink"];

const elementName = (name) =>
  name.type === "JSXIdentifier" ? name.name
    : name.type === "JSXMemberExpression" ? `${elementName(name.object)}.${name.property.name}`
    : `${name.namespace.name}:${name.name.name}`;

const fixedValue = (value) => {
  if (value?.type === "Literal") return typeof value.value === "string";
  if (value?.type !== "JSXExpressionContainer") return false;
  const { expression } = value;
  return (expression.type === "Literal" && typeof expression.value === "string")
    || (expression.type === "Identifier" && expression.name === "usage");
};

export default {
  rules: {
    "named-controls": {
      meta: {
        type: "problem",
        docs: { description: "Recording names go only on buttons and links, as fixed names" },
        messages: {
          element: "data-usage goes only on a button or a link ({{allowed}}), never on <{{name}}>: the recorder must never sit on a field, an editor or record content.",
          value: "data-usage is a fixed name from usageControlLabels (shared/app-usage.ts), written as a string, or a component's `usage` prop.",
        },
        schema: [],
      },
      create(context) {
        return {
          "JSXAttribute[name.name='data-usage']"(node) {
            const name = elementName(node.parent.name);
            if (!namedElements.includes(name))
              context.report({ node, messageId: "element", data: { name, allowed: namedElements.join(", ") } });
            if (!fixedValue(node.value)) context.report({ node, messageId: "value" });
          },
        };
      },
    },
  },
};
