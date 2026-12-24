import ts from "typescript";

// Every button whose action deletes is red. A button counts as a
// delete button when its label (text, aria-label, title or a wording key) says
// "delete" (a wording key's default text included), or it shows a trash icon. It is red when it uses
// variant="destructive" (white on red), variant="destructive-outline" (red text
// and border, a row's Delete) or variant="destructive-ghost" (red text
// or icon), the live-edit red trash class "layout-delete", or the selection
// bar's "selection-bar__danger" (red text for its dark background).

export type DeleteButton = { file: string; line: number; label: string; red: boolean };

const attr = (element: ts.JsxOpeningLikeElement, name: string) => {
  const found = element.attributes.properties.find(
    (property): property is ts.JsxAttribute => ts.isJsxAttribute(property) && property.name.getText() === name,
  );
  return found?.initializer?.getText() ?? null;
};

const tagName = (element: ts.JsxOpeningLikeElement) => element.tagName.getText();

// The words a button shows or announces, and whether it holds a trash icon.
function describe(node: ts.JsxElement | ts.JsxSelfClosingElement) {
  const opening = ts.isJsxElement(node) ? node.openingElement : node;
  const words: string[] = [attr(opening, "aria-label") ?? "", attr(opening, "title") ?? ""];
  let trash = false;
  const visit = (child: ts.Node) => {
    // A child's props (a wording key's id, an icon's size) aren't its words.
    if (ts.isJsxAttributes(child)) return;
    if (ts.isJsxText(child)) words.push(child.getText());
    if (ts.isStringLiteral(child) || ts.isNoSubstitutionTemplateLiteral(child)) words.push(child.text);
    if (ts.isJsxOpeningElement(child) || ts.isJsxSelfClosingElement(child)) {
      if (/^Trash2?$/.test(tagName(child))) trash = true;
    }
    ts.forEachChild(child, visit);
  };
  if (ts.isJsxElement(node)) node.children.forEach(visit);
  return { opening, label: words.join(" ").replace(/\s+/g, " ").trim(), trash };
}

export function findDeleteButtons(file: string, source: string): DeleteButton[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: DeleteButton[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node;
      if (["Button", "button"].includes(tagName(opening))) {
        const { label, trash } = describe(node);
        if (trash || /\bdelete\b/i.test(label)) {
          const variant = attr(opening, "variant") ?? "";
          const className = attr(opening, "className") ?? "";
          const red = /"destructive(-ghost|-outline)?"/.test(variant) || /\bselection-bar__danger\b/.test(className) || (/\blayout-delete\b/.test(className) && !/layout-delete--neutral/.test(className));
          found.push({ file, line: sourceFile.getLineAndCharacterOfPosition(opening.getStart()).line + 1, label: label || "(trash icon)", red });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}
