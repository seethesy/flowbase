import { useLayoutEffect, type ReactNode } from "react";
import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { baseBeoContent, rich, type RichDoc } from "../../shared/document-template";
import { attachedSrc } from "../../shared/rich-text";
import { RichField } from "../../src/features/sales/structured-editor/rich-field";

// The text box of a template's locked text and of a document's custom section.

const id = "00000000-0000-4000-8000-00000000000a";
const text: RichDoc = rich.doc({ type: "paragraph", content: [{ type: "text", text: "Park behind the hall" }, { type: "image", attrs: { src: attachedSrc(id), width: 120, height: 80 } }] });
const field = <RichField label="Text of Parking" value={text} onChange={vi.fn()} style={baseBeoContent().style} pictures={{ [id]: "https://files.example/picture.png" }} />;
const reads = () => [
  screen.getByRole("textbox", { name: "Text of Parking" }).textContent,
  document.querySelector("img[data-attachment]")?.getAttribute("src"),
];
const shown = ["Park behind the hall", "https://files.example/picture.png"];

it("shows its text and its pictures", () => {
  render(field);
  expect(reads()).toEqual(shown);
});

// The editor is made while the page is drawn, and thrown away and made again when
// that takes longer than a moment, as when the page editor opens.
it("shows them when the page takes long to draw", async () => {
  const due: (() => void)[] = [];
  const timers = vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void) => { due.push(run); return 0; }) as unknown as typeof setTimeout);
  const Slow = ({ children }: { children: ReactNode }) => {
    useLayoutEffect(() => { due.splice(0).forEach((run) => run()); }, []);
    return children;
  };
  render(<Slow>{field}</Slow>);
  timers.mockRestore();
  await act(async () => {});
  expect(reads()).toEqual(shown);
});
