// @vitest-environment node
import { expect, it } from "vitest";
import { docButtonState, docMenuState } from "../../src/features/events/event-docs";

// Each Event details document button is enabled when there is a
// document, disabled (grey) when there isn't, and hidden when the viewer may
// not see that type.
it("enables, greys out or hides each document button", () => {
  expect(docButtonState({ allowed: true, url: "/proposals/p1", external: false })).toBe("enabled");
  expect(docButtonState({ allowed: true, url: "/documents/d1", external: false })).toBe("enabled");
  expect(docButtonState({ allowed: true, url: null, external: false })).toBe("disabled");
  expect(docButtonState({ allowed: false, url: null, external: false })).toBe("hidden");
  expect(docButtonState(undefined)).toBe("hidden");
});

// A missing Proposal, BEO or Invoice the viewer may make is a
// "Not created yet" row; Contract and Payment are never made from the menu.
it("opens, creates, greys out or hides each Documents menu row", () => {
  expect(docMenuState("beo", { allowed: true, url: "/events/e1/beo/b1", external: false })).toBe("open");
  expect(docMenuState("beo", { allowed: true, url: null, external: false, creatable: true })).toBe("create");
  expect(docMenuState("invoice", { allowed: true, url: null, external: false, creatable: true })).toBe("create");
  expect(docMenuState("proposal", { allowed: true, url: null, external: false })).toBe("none");
  expect(docMenuState("contract", { allowed: true, url: null, external: false, creatable: true })).toBe("none");
  expect(docMenuState("payment", { allowed: true, url: null, external: false, creatable: true })).toBe("none");
  expect(docMenuState("invoice", { allowed: false, url: null, external: false })).toBe("hidden");
  expect(docMenuState("invoice", undefined)).toBe("hidden");
});
