import { globSync, readFileSync } from "node:fs";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DetailDrawer, DrawerFooter, FormDrawer, UploadDropZone } from "../../src/components/shared";
import { breadcrumbTrail } from "../../src/app/navigation";

// batch-row-actions-drawers (Dec 8 UI audit): row Delete buttons (FLOW-738),
// one create-drawer footer (FLOW-739), check boxes (FLOW-740) and the shared
// upload drop zone (FLOW-741).

const source = (file: string) => readFileSync(file, "utf8");

describe("FLOW-738 row Delete buttons", () => {
  it("draws every row's Delete as the outlined red button (AC1)", () => {
    const rows: [string, RegExp][] = [
      ["src/features/sales/delete-proposal.tsx", /<Button variant="destructive-outline" aria-label=\{`Delete \$\{proposal\.title\}`\}/],
      ["src/features/notes/notes-pages.tsx", /<Button variant="destructive-outline" onClick=\{\(\) => void act\(async \(\) => \{ await notesApi\.archive/],
      ["src/features/settings/archived.tsx", /<Button variant="destructive-outline"[^>]*permanently`\}/],
    ];
    // FLOW-750: a task row's Delete moved into the row's menu.
    for (const [file, pattern] of rows) expect(source(file), file).toMatch(pattern);
  });

  it("keeps the outline red: red text and border on no fill", () => {
    const css = source("src/styles/globals.css");
    expect(css).toMatch(/\.btn-danger-outline \{\s*background: var\(--surface\);\s*border-color: var\(--error\);\s*color: var\(--error\);/);
  });

  it("puts Delete task in More only, and Clear history under the Deleted records table", () => {
    const task = source("src/features/tasks/tasks.tsx");
    expect(task).not.toMatch(/task-delete-footer/);
    expect(task).toMatch(/id: "delete", kind: "destructive", text: "Delete task", label: <T id="tasks.task-detail.delete">Delete task<\/T>/);
    const history = source("src/features/settings/archived.tsx");
    expect(history.indexOf('copyKey="settings.deleted-records"')).toBeLessThan(history.indexOf('id="settings.deleted-records.clear"'));
  });
});

describe("FLOW-739 the create-drawer footer", () => {
  it("puts Cancel then the primary button in the drawer's footer, outside the scrolling body", () => {
    const onSubmit = vi.fn();
    const onClose = vi.fn();
    render(<FormDrawer onClose={onClose} title="New thing" onSubmit={onSubmit} saveLabel="Create thing" cancelLabel="Cancel">
      <input aria-label="Name" />
    </FormDrawer>);
    const dialog = screen.getByRole("dialog", { name: "New thing" });
    const foot = dialog.querySelector(".drawer-foot")!;
    expect(foot).not.toBeNull();
    expect(dialog.querySelector(".drawer-body")!.contains(foot)).toBe(false);
    expect([...foot.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Cancel", "Create thing"]);
    // The primary button still submits the form.
    fireEvent.click(screen.getByRole("button", { name: "Create thing" }));
    expect(onSubmit).toHaveBeenCalledWith(dialog.querySelector("form"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("lets a DetailDrawer use the same footer for its own form", () => {
    const submit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    render(<DetailDrawer open onClose={() => {}} title="Invite"
      footer={<DrawerFooter form="invite-form" onCancel={() => {}} cancelLabel="Close" saveLabel="Send invite" />}>
      <form id="invite-form" onSubmit={submit}><input aria-label="Email" /></form>
    </DetailDrawer>);
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("uses the shared footer for every create drawer the audit named (AC1)", () => {
    const formDrawers = ["src/features/leads/lead-entry.tsx", "src/features/events/event-form.tsx", "src/features/sales/clients.tsx",
      "src/features/sales/new-proposal.tsx", "src/features/beo/new-beo.tsx", "src/features/inventory/purchasing.tsx"];
    for (const file of formDrawers) expect(source(file), file).toMatch(/<FormDrawer\b/);
    expect(source("src/features/leads/lead-entry.tsx")).not.toMatch(/page-actions/);
  });

  it("shows New event's required count only after the first Create event (AC2)", () => {
    expect(source("src/features/events/event-form.tsx")).toMatch(/footerNote=\{missing\.length\s*\? tried && /);
  });
});

describe("FLOW-740 check boxes", () => {
  it("draws the app's checkbox as a rounded square, like a Dropdown's checkbox option", () => {
    const css = source("src/styles/globals.css");
    const rule = css.slice(css.indexOf("input.round-check,\n.rich-text input[type=\"checkbox\"] {"));
    expect(rule.slice(0, rule.indexOf("}"))).toMatch(/border-radius: 4px;/);
  });
});

describe("FLOW-741 the shared upload drop zone", () => {
  it("passes chosen and dropped files on, and lists them", () => {
    const onFiles = vi.fn();
    const pdf = new File(["%PDF"], "menu.pdf", { type: "application/pdf" });
    const { rerender } = render(<UploadDropZone label="Menu files" multiple onFiles={onFiles} />);
    const input = screen.getByLabelText("Menu files") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [pdf] } });
    expect(onFiles).toHaveBeenLastCalledWith([pdf]);
    const docx = new File(["PK"], "beo.docx");
    fireEvent.drop(input.closest("label")!, { dataTransfer: { files: [docx, pdf] } });
    expect(onFiles).toHaveBeenLastCalledWith([docx, pdf]);
    rerender(<UploadDropZone label="Menu files" multiple onFiles={onFiles} files={[pdf]} />);
    expect(screen.getByText("menu.pdf")).toBeInTheDocument();
  });

  it("takes one file when not multiple, and nothing while disabled", () => {
    const onFiles = vi.fn();
    const one = new File(["a"], "a.docx");
    const two = new File(["b"], "b.docx");
    const { rerender } = render(<UploadDropZone label="BEO file" onFiles={onFiles} />);
    fireEvent.drop(screen.getByLabelText("BEO file").closest("label")!, { dataTransfer: { files: [one, two] } });
    expect(onFiles).toHaveBeenLastCalledWith([one]);
    rerender(<UploadDropZone label="BEO file" onFiles={onFiles} disabled />);
    onFiles.mockClear();
    fireEvent.drop(screen.getByLabelText("BEO file").closest("label")!, { dataTransfer: { files: [one] } });
    expect(onFiles).not.toHaveBeenCalled();
  });

  it("leaves no visible raw file input on any screen (AC1)", () => {
    const offenders = globSync("src/**/*.tsx")
      .filter((file) => !file.replaceAll("\\", "/").endsWith("components/shared/upload-drop-zone.tsx"))
      .flatMap((file) => [...source(file).matchAll(/<input\b[^>]*?type="file"[^>]*?\/>/gs)]
        .filter((match) => !/\bhidden\b/.test(match[0]))
        .map(() => file));
    expect(offenders).toEqual([]);
  });

  it("gives the import pages a crumb back to Settings › Imports", () => {
    const labels = (path: string) => breadcrumbTrail(path, null).map((crumb) => crumb.label);
    expect(labels("/settings/imports/files/beos")).toEqual(["Workspace", "Settings", "Imports", "Import BEOs"]);
    expect(breadcrumbTrail("/settings/imports/files/proposals", null)[2].to).toBe("/settings?view=imports");
  });
});
