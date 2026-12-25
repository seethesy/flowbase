// The text of a caught error never leaves the Worker as it is: a database error's
// message and stack hold the statement and the values of the record it was about.
// worker/errors.ts describes an error safely for a log line, a stored text or
// Sentry, so everywhere else in worker/ this rule refuses a caught error handed to
// `console`, and its message, stack or text read. Comparing the text is fine (it
// goes nowhere), and so is reading it after `instanceof` one of the app's own
// error classes, whose messages the app writes itself.

const MESSAGE = "A caught error's text can hold a client's details. Use errorFields (a log line), describeError (a stored text) or reportableError (Sentry) from worker/errors.ts; for a text staff read, staffReason from worker/hono.ts.";
const ERROR_NAME = /^(e|err|error|cause|reason|exception|failure|thrown)$/i;
const TEXT = new Set(["message", "stack"]);
// Methods that answer yes or no about a text, and ones that keep it a text.
const ASKS = new Set(["includes", "startsWith", "endsWith"]);
const KEEPS = new Set(["toLowerCase", "toUpperCase", "trim"]);
const EQUALITY = new Set(["===", "!==", "==", "!="]);
const WRAPPERS = new Set(["TSAsExpression", "TSNonNullExpression", "TSTypeAssertion", "TSSatisfiesExpression", "ChainExpression"]);
const FUNCTIONS = new Set(["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"]);
const EXITS = new Set(["ReturnStatement", "ThrowStatement", "ContinueStatement", "BreakStatement"]);

const unwrap = (node) => (node && WRAPPERS.has(node.type) ? unwrap(node.expression) : node);
const nameOf = (member) => (member.computed ? (member.property.type === "Literal" ? String(member.property.value) : "") : member.property.name);
const isCall = (node, name) => node?.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === name;
const isMethod = (node, object, name) => node?.type === "CallExpression" && node.callee.type === "MemberExpression" &&
  (!object || (node.callee.object.type === "Identifier" && node.callee.object.name === object)) && (!name || nameOf(node.callee) === name);

const rule = {
  meta: { type: "problem", schema: [], messages: { text: MESSAGE } },
  create(context) {
    const { sourceCode } = context;

    const variableOf = (id) => {
      for (let scope = sourceCode.getScope(id); scope; scope = scope.upper) {
        const found = scope.set.get(id.name);
        if (found) return found;
      }
      return undefined;
    };

    // A function's parameter that holds a caught error: what a promise's rejection
    // handler gets, or one named and typed as such.
    const takesError = (fn, param) => {
      const id = param.type === "AssignmentPattern" ? param.left : param;
      const call = fn.parent;
      if (call.type === "CallExpression" && fn.params[0] === param) {
        if (isMethod(call, null, "catch") && call.arguments[0] === fn) return true;
        if (isMethod(call, null, "then") && call.arguments[1] === fn) return true;
      }
      const type = id.typeAnnotation?.typeAnnotation;
      if (type?.type === "TSTypeReference" && type.typeName.name === "Error") return true;
      return id.type === "Identifier" && ERROR_NAME.test(id.name) && (!type || type.type === "TSUnknownKeyword" || type.type === "TSAnyKeyword");
    };

    const known = new Map();
    const isErrorVariable = (variable) => {
      if (!variable) return false;
      if (known.has(variable)) return known.get(variable);
      // Until it is settled, so a variable set from itself ends.
      known.set(variable, false);
      const caught = variable.defs.some((def) => {
        if (def.type === "CatchClause") return def.node.param === def.name;
        if (def.type === "Parameter") return def.node.params.some((param) => (param === def.name || param.left === def.name) && takesError(def.node, param));
        return def.type === "Variable" && def.node.id === def.name && def.node.init && isError(def.node.init);
      }) || variable.references.some((ref) => ref.writeExpr && ref.identifier.parent.type === "AssignmentExpression" &&
        ref.identifier.parent.left === ref.identifier && isError(ref.writeExpr));
      known.set(variable, caught);
      return caught;
    };
    // Whether an expression is a caught error, or what caused one.
    const isError = (raw) => {
      const node = unwrap(raw);
      if (!node) return false;
      if (node.type === "Identifier") return isErrorVariable(variableOf(node));
      if (node.type === "MemberExpression") return nameOf(node) === "cause" && isError(node.object);
      if (node.type === "LogicalExpression") return isError(node.left) || isError(node.right);
      if (node.type === "ConditionalExpression") return isError(node.consequent) || isError(node.alternate);
      return false;
    };
    // An error on its own or inside the literal around it.
    const holdsError = (raw) => {
      const node = unwrap(raw);
      if (node?.type === "ObjectExpression")
        return node.properties.some((prop) => holdsError(prop.type === "SpreadElement" ? prop.argument : prop.value));
      if (node?.type === "ArrayExpression") return node.elements.some((each) => each && holdsError(each.type === "SpreadElement" ? each.argument : each));
      return isError(node);
    };

    // Whether a text only answers a question here: compared, or asked what it holds.
    const isCompared = (node) => {
      const { parent } = node;
      if (WRAPPERS.has(parent.type)) return isCompared(parent);
      if (parent.type === "LogicalExpression" && parent.operator !== "&&" && parent.left === node) return isCompared(parent);
      if (parent.type === "BinaryExpression") return EQUALITY.has(parent.operator);
      if (parent.type === "SwitchStatement") return parent.discriminant === node;
      if (parent.type === "CallExpression") return parent.arguments[0] === node && isMethod(parent, null, "test");
      if (parent.type !== "MemberExpression" || parent.object !== node) return false;
      const call = parent.parent.type === "ChainExpression" ? parent.parent.parent : parent.parent;
      if (call.type !== "CallExpression" || unwrap(call.callee) !== parent) return false;
      return ASKS.has(nameOf(parent)) || (KEEPS.has(nameOf(parent)) && isCompared(call));
    };

    // The app's own class: declared in this file or imported from one of the app's.
    const isOwnClass = (node) => node.type === "Identifier" && (variableOf(node)?.defs ?? []).some((def) =>
      def.type === "ClassName" || (def.type === "ImportBinding" && String(def.parent.source.value).startsWith(".")));
    // Whether a test that comes out `outcome` means the variable is one of those.
    const proves = (raw, outcome, variable) => {
      const test = unwrap(raw);
      if (test.type === "UnaryExpression" && test.operator === "!") return proves(test.argument, !outcome, variable);
      if (test.type === "LogicalExpression" && test.operator !== "??") {
        const both = (test.operator === "&&") === outcome;
        const sides = [test.left, test.right].map((side) => proves(side, outcome, variable));
        return both ? sides.some(Boolean) : sides.every(Boolean);
      }
      return outcome && test.type === "BinaryExpression" && test.operator === "instanceof" &&
        unwrap(test.left).type === "Identifier" && variableOf(unwrap(test.left)) === variable && isOwnClass(test.right);
    };
    const leaves = (statement) => EXITS.has(statement.type) || (statement.type === "BlockStatement" && statement.body.length > 0 && leaves(statement.body.at(-1)));
    const isOwn = (raw) => {
      const id = unwrap(raw);
      if (id.type !== "Identifier") return false;
      const variable = variableOf(id);
      for (let node = id; node.parent; node = node.parent) {
        const { parent } = node;
        if (parent.type === "ConditionalExpression" || parent.type === "IfStatement") {
          if (parent.consequent === node && proves(parent.test, true, variable)) return true;
          if (parent.alternate === node && proves(parent.test, false, variable)) return true;
        }
        if (parent.type === "LogicalExpression" && parent.right === node && parent.operator !== "??" && proves(parent.left, parent.operator === "&&", variable)) return true;
        const list = parent.type === "SwitchCase" ? parent.consequent : parent.type === "BlockStatement" ? parent.body : [];
        const before = list.slice(0, Math.max(list.indexOf(node), 0));
        if (before.some((each) => each.type === "IfStatement" && !each.alternate && leaves(each.consequent) && proves(each.test, false, variable))) return true;
        if (FUNCTIONS.has(parent.type) && variable?.scope.block === parent) return false;
      }
      return false;
    };

    const report = (node) => context.report({ node, messageId: "text" });
    // A text made from the whole error: String(error), `${error}`, "" + error.
    const checkText = (node, error) => {
      if (isError(error) && !isCompared(node) && !isOwn(error)) report(node);
    };
    const checkPattern = (pattern) => {
      for (const prop of pattern.properties)
        if (prop.type === "RestElement" || TEXT.has(prop.key.name ?? prop.key.value)) report(prop);
    };

    return {
      MemberExpression(node) {
        if (TEXT.has(nameOf(node)) && isError(node.object) && !isCompared(node) && !isOwn(node.object)) report(node);
      },
      CallExpression(node) {
        if (node.callee.type === "MemberExpression" && node.callee.object.type === "Identifier" && node.callee.object.name === "console") {
          for (const arg of node.arguments) if (holdsError(arg.type === "SpreadElement" ? arg.argument : arg)) report(arg);
        } else if (isCall(node, "String") && node.arguments[0]) checkText(node, node.arguments[0]);
        else if (isMethod(node, null, "toString")) checkText(node, node.callee.object);
        else if (isMethod(node, "JSON", "stringify") && node.arguments[0] && holdsError(node.arguments[0])) report(node);
      },
      TemplateLiteral(node) {
        for (const each of node.expressions) checkText(node, each);
      },
      BinaryExpression(node) {
        if (node.operator === "+") for (const side of [node.left, node.right]) checkText(node, side);
      },
      CatchClause(node) {
        if (node.param?.type === "ObjectPattern") checkPattern(node.param);
      },
      VariableDeclarator(node) {
        if (node.id.type === "ObjectPattern" && node.init && isError(node.init) && !isOwn(node.init)) checkPattern(node.id);
      },
      AssignmentExpression(node) {
        if (node.left.type === "ObjectPattern" && isError(node.right) && !isOwn(node.right)) checkPattern(node.left);
      },
      ":function"(node) {
        for (const param of node.params) if (param.type === "ObjectPattern" && takesError(node, param)) checkPattern(param);
      },
    };
  },
};

export default { rules: { "no-caught-error-text": rule } };
