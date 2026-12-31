import type { Layout, TextItem } from "../../../shared/doc-layout";

// The lines of text on a document's pages, as someone reads them: neighbouring
// texts on one line are one, texts apart (two columns, a servings number at the
// right edge) are lines of their own.

export type DrawnLine = { page: number; x: number; right: number; y: number; size: number; text: string };

export function drawnLines(layout: Pick<Layout, "pages">): DrawnLine[] {
  return layout.pages.flatMap(({ number, items }) => {
    const lines: DrawnLine[] = [];
    for (const item of items.filter((one): one is TextItem => one.kind === "text")) {
      const last = lines[lines.length - 1];
      const near = last && Math.abs(last.y - item.y) < 0.5 && item.x - last.right < 6 && item.x > last.x;
      if (near) Object.assign(last, { text: last.text + item.text, right: item.x + item.width, size: Math.max(last.size, item.size) });
      else lines.push({ page: number, x: item.x, right: item.x + item.width, y: item.y, size: item.size, text: item.text });
    }
    return lines.map((line) => ({ ...line, text: line.text.trim() }));
  });
}

export const pageText = (layout: Pick<Layout, "pages">, page: number) => drawnLines(layout).filter((line) => line.page === page).map((line) => line.text).join("\n");
export const find = (lines: readonly DrawnLine[], text: string | RegExp) => {
  const found = lines.find((line) => (typeof text === "string" ? line.text === text : text.test(line.text)));
  if (!found) throw new Error(`No line says ${String(text)}.`);
  return found;
};

// Two lines that share some of their space, if any do.
export function overlap(lines: readonly DrawnLine[]): [string, string] | null {
  for (const [index, one] of lines.entries())
    for (const other of lines.slice(index + 1))
      if (one.page === other.page && one.x < other.right - 0.01 && other.x < one.right - 0.01 && Math.abs(one.y - other.y) < Math.min(one.size, other.size) * 0.9) return [one.text, other.text];
  return null;
}
