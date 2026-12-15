import { gridActions } from "../../src/app/live-edit/grid-actions";
import type { ItemFrame } from "../../src/app/live-edit/grid-canvas";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { describeElement, elementKinds, type ElementKind } from "../../src/app/live-edit/element-kinds";
import { InspectorTabs } from "../../src/app/live-edit/inspector-tabs";
import { MiniToolbar } from "../../src/app/live-edit/mini-toolbar";

// Read the actual selectable union, so adding a kind without registering it
// fails this test as well as the registry's compile-time coverage check.
it("registers every selectable kind and every saved text/box kind", () => {
  const source = ts.createSourceFile("editor-context.tsx", readFileSync("src/app/live-edit/editor-context.tsx", "utf8"), ts.ScriptTarget.Latest);
  const declaration = source.statements.find((node): node is ts.TypeAliasDeclaration => ts.isTypeAliasDeclaration(node) && node.name.text === "SelectionKind")!;
  expect(ts.isUnionTypeNode(declaration.type)).toBe(true);
  const kinds = (declaration.type as ts.UnionTypeNode).types.map((node) => (node as ts.LiteralTypeNode).literal.getText(source).slice(1, -1));
  for (const kind of [...kinds, "card", "fields", "field", "heading", "text", "note", "divider", "hint", "list"]) {
    expect(elementKinds, kind).toHaveProperty(kind);
    const description = describeElement(kind as ElementKind);
    expect(description.name).not.toBe("");
    expect(new Set(description.tabs).size).toBe(description.tabs.length);
    expect(new Set(description.actions).size).toBe(description.actions.length);
  }
});

describe("registry consumers", () => {
  it("uses the kind's tab availability and keeps a record's own title", () => {
    render(<InspectorTabs kind="subheading" name="Guest list" tabs={{ content: "Words", style: "Unused", visibility: "Who sees it" }} />);
    expect(screen.getByRole("tablist", { name: "Guest list settings" })).toBeInTheDocument();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Content", "Visibility"]);
    expect(screen.queryByRole("tab", { name: "Style" })).toBeNull();
  });
  it("gives a table a Style tab for its header bar's Show header", () => {
    expect(describeElement("table").tabs).toEqual(["content", "style", "visibility"]);
  });
  it("preserves all tabs for page text while inline text has only its existing tabs", () => {
    expect(describeElement("text", "page").tabs).toEqual(["content", "layout", "style", "visibility"]);
    expect(describeElement("text").tabs).toEqual(["content", "visibility"]);
    expect(describeElement("field", "box").actions).not.toContain("edit");
  });
  it("orders and limits toolbar bindings according to the entry", () => {
    render(<MiniToolbar kind="table" name="Guests" actions={["hide", "move", "edit"].map((id) => ({ id, label: id, name: id }))} />);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["edit", "hide"]);
  });
});

it("shares grid movement without turning a pointer drag into a keyboard pickup", () => {
  const frame = { startMove: vi.fn(), pickUp: vi.fn() } as unknown as ItemFrame;
  const restack = vi.fn();
  const actions = gridActions({ name: "Note", frame, locked: false, free: true, onLock: vi.fn(), onRestack: restack });
  render(<MiniToolbar kind="note" context="page" name="Note" actions={actions} />);
  const move = screen.getByRole("button", { name: "Move Note" });
  fireEvent.pointerDown(move);
  fireEvent.click(move, { detail: 1 });
  expect(frame.startMove).toHaveBeenCalledOnce();
  expect(frame.pickUp).not.toHaveBeenCalled();
  fireEvent.click(move, { detail: 0 });
  expect(frame.pickUp).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Bring Note forward" }));
  expect(restack).toHaveBeenCalledWith("forward");
});
