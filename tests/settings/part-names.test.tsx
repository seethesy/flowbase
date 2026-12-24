import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { T } from "../../src/app/copy";
import { CardPartsList } from "../../src/app/live-edit/card-parts";
import { EditorProvider } from "../../src/app/live-edit/editor-context";
import { elementName, isCopyKey } from "../../src/app/live-edit/element-kinds";
import { PageLayoutProvider, type PageLayout } from "../../src/app/live-edit/layout-context";
import { LayoutItem, LayoutRow, rowItemOf } from "../../src/app/live-edit/layout-row";
import { SearchInput } from "../../src/components/shared";
import { TestAuth } from "../auth-provider";

// Live edit names every page part in words ("Search box"), falling
// back to the part's kind, never to a wording key such as
// "proposals.library.search.placeholder".

const Field = (props: { copyId?: string }) => <input aria-label="Field" data-copy-id={props.copyId} />;
const layout = { pageKey: "proposals.library", record: null, saved: null, doc: null, editing: true, update: vi.fn(), reset: vi.fn(), dirty: false } as PageLayout;
const mount = (node: ReactNode) =>
  render(<TestAuth><EditorProvider><PageLayoutProvider value={layout}>{node}</PageLayoutProvider></EditorProvider></TestAuth>);
// Every selectable part's name, as the breadcrumb, toolbar and Parts list read it.
const partLabels = () => [...document.querySelectorAll("[data-selectable]")].map((part) => part.getAttribute("aria-label") ?? "");

describe("part names", () => {
  it("knows a dot-separated wording key from words", () => {
    for (const key of ["proposals.library.search.placeholder", "invoices.search", "shared.data-table.search.placeholder", "a_b.c-d"])
      expect(isCopyKey(key), key).toBe(true);
    for (const words of ["Search Box", "New Proposal", "No proposal template yet, so new…", "Dr. Smith", "Leads", "v1.2 notes", ""])
      expect(isCopyKey(words), words).toBe(false);
  });

  it("names an element labelled with a key by its kind", () => {
    expect(elementName("button", "proposals.library.search.placeholder")).toBe("Button");
    expect(elementName("table", "staffing.schedule.my-shifts")).toBe("Table");
    expect(elementName("button", "New Proposal")).toBe("New Proposal");
  });

  it("names a row item by its words or its kind, never its id", () => {
    const search = <SearchInput value="" onChange={() => undefined} placeholder="Search proposals…" copyId="proposals.library.search.placeholder" />;
    expect(rowItemOf(search)).toEqual({ id: "proposals.library.search.placeholder", name: "Search Box" });
    expect(rowItemOf(<Field copyId="s.vendor.placeholder" />)).toEqual({ id: "s.vendor.placeholder", name: "Text Box" });
    expect(rowItemOf(<button><T id="a.b.empty">{""}</T></button>)?.name).toBe("Button");
    expect(rowItemOf(<LayoutItem id="x.y.z"><span /></LayoutItem>)?.name).toBe("Button");
    for (const node of [search, <Field copyId="s.vendor.placeholder" />, <button><T id="a.b.empty">{""}</T></button>, <LayoutItem id="x.y.z"><span /></LayoutItem>])
      expect(isCopyKey(rowItemOf(node)!.name)).toBe(false);
  });

  it("lists a card's parts in words in the Inspector, with no wording keys", async () => {
    mount(<>
      <div data-block-id="files">
        <LayoutRow rowKey="files.parts" part>
          <SearchInput value="" onChange={() => undefined} placeholder="Search proposals…" copyId="proposals.library.search.placeholder" />
          <Field copyId="proposals.library.vendor.placeholder" />
          <button type="button"><T id="proposals.library.new">New Proposal</T></button>
        </LayoutRow>
      </div>
      <CardPartsList blockId="files" name="Proposal Files" kind="files" />
    </>);
    const list = await screen.findByRole("list", { name: "Proposal Files Parts" });
    const names = [...list.querySelectorAll("button")].map((button) => button.textContent ?? "");
    expect(names).toEqual(["Search Box", "Text Box", "New Proposal"]);
    for (const name of [...names, ...partLabels()]) expect(isCopyKey(name), name).toBe(false);
  });
});
