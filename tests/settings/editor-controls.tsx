import type { ReactNode } from "react";
import { fireEvent, screen, within } from "@testing-library/react";
import { useLiveEdit } from "../../src/app/copy";
import { EditorProvider } from "../../src/app/live-edit/editor-context";
import EditorShell from "../../src/app/live-edit/editor-shell";
import { LiveEditControls } from "../../src/app/live-edit/live-edit";

// The Workspace Builder's Edit page button and, while editing, its top bar,
// for unit tests that mount a screen without the app shell.
function Shell() {
  const live = useLiveEdit();
  return live.editing ? <EditorShell pageName="Test page" /> : null;
}
// The page goes inside (`children`) when a test selects an element on it, so
// its inspector tabs reach the shell.
export function EditorControls({ children }: { children?: ReactNode }) {
  return (
    <EditorProvider>
      <LiveEditControls />
      <Shell />
      {children}
    </EditorProvider>
  );
}
// The editor panel's Inspector tab, and one of the element's tabs.
export const inspector = () => screen.getByRole("tabpanel", { name: "Inspector" });
// (Its chrome loads lazily, so the tab is awaited.)
export async function inspectorTab(name: "Content" | "Layout" | "Style" | "Visibility") {
  fireEvent.click(await within(inspector()).findByRole("tab", { name }));
  return within(inspector()).getByRole("tabpanel");
}
// Selects an element on the page by its name (a heading, a button, a table),
// from the keyboard: a press would select the organizer around it first.
export async function selectElement(name: string | RegExp) {
  const element = await screen.findByRole("group", { name });
  element.focus();
  fireEvent.keyDown(element, { key: "Enter" });
}
export const startEditing = () => fireEvent.click(screen.getByRole("button", { name: "Edit Page" }));
// Leaves the editor with changes waiting: Cancel asks, and Discard drops them.
export async function discardChanges() {
  fireEvent.click(within(screen.getByRole("toolbar", { name: "Page Editor" })).getByRole("button", { name: "Cancel" }));
  fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
  await screen.findByRole("button", { name: "Edit Page" });
}
export const saveButton = () => screen.getByRole("button", { name: "Save Changes" });
// Save changes ▾ › Save and exit.
export function saveAndExit() {
  fireEvent.click(saveButton());
  fireEvent.click(screen.getByRole("menuitem", { name: "Save and Exit" }));
}
