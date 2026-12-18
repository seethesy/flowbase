import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FormDrawer } from "../../src/components/shared";

function form(props: Partial<Parameters<typeof FormDrawer>[0]> = {}) {
  const onSubmit = vi.fn();
  render(
    <FormDrawer onClose={() => {}} title="New lead" onSubmit={onSubmit} saveLabel="Save lead" cancelLabel="Cancel" {...props}>
      <input aria-label="Name" />
    </FormDrawer>,
  );
  return { card: screen.getByRole("dialog", { name: "New lead" }) };
}

// One press saves once: while onSubmit runs, the save button is disabled
// and another submit is ignored; after a failure it can be pressed again.
describe("a form's save while it is saving", () => {
  it("disables the button and ignores a second submit until onSubmit settles", async () => {
    let finish: (failed?: boolean) => void = () => {};
    const onSubmit = vi.fn(() => new Promise<void>((resolve, reject) => {
      finish = (failed) => (failed ? reject(new Error("failed")) : resolve());
    }).catch(() => undefined));
    const { card } = form({ onSubmit });
    const button = within(card).getByRole("button", { name: "Save lead" });
    const element = card.querySelector("form")!;
    act(() => { fireEvent.submit(element); fireEvent.submit(element); });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();
    await act(async () => finish(true));
    expect(button).toBeEnabled();
    act(() => { fireEvent.submit(element); });
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it("keeps the button disabled while saving even when saveDisabled is false", () => {
    const { card } = form({ saving: true, saveDisabled: false });
    expect(within(card).getByRole("button", { name: "Save lead" })).toBeDisabled();
  });
});
