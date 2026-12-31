import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { joined, T } from "../../src/app/copy";
import { FactDot, Facts, gluedDots } from "../../src/components/shared/facts";

const drawn = (node: React.ReactNode) => render(<div>{node}</div>).container.firstElementChild!;

describe("Facts", () => {
  it("puts a dot between two facts, never before the first or after the last", () => {
    const line = drawn(<Facts>{"Smith wedding"}<b>May 8</b>{"Sam Lee"}</Facts>);
    expect(line.textContent).toBe("Smith wedding · May 8 · Sam Lee");
    const facts = [...line.querySelectorAll(".facts-item")];
    expect(facts.map((fact) => fact.querySelectorAll(".facts-dot").length)).toEqual([0, 1, 1]);
    // The dot comes before its fact, so a fact that moves to the next line
    // takes it along, to where the line is clipped.
    expect(facts[1].firstElementChild).toHaveClass("facts-dot");
  });

  it("leaves empty facts out with their dots", () => {
    expect(drawn(<Facts>{null}{""}{"May 8"}{false}{undefined}{"Sam Lee"}</Facts>).textContent).toBe("May 8 · Sam Lee");
    expect(drawn(<Facts>{"May 8"}{null}</Facts>).textContent).toBe("May 8");
    expect(drawn(<Facts>{null}{""}</Facts>)).toBeEmptyDOMElement();
  });
});

describe("a dot in running text", () => {
  const glued = (node: Element) => [...node.querySelectorAll(".fact-dot")].map((dot) => dot.textContent);

  it("is one piece with its spaces in every wording and joined list, and reads the same", () => {
    const wording = drawn(<T id="production.overview.today-date" values={{ date: "Fri, Dec 11" }}>{"Today · {date}"}</T>);
    expect(wording.textContent).toBe("Today · Fri, Dec 11");
    expect(glued(wording)).toEqual([" · "]);
    const list = drawn(joined(["Rental", null, <T key="kind" id="labels.item-kind.linen">Linen</T>, "Ivory"]));
    expect(list.textContent).toBe("Rental · Linen · Ivory");
    expect(glued(list)).toEqual([" · ", " · "]);
    expect(glued(drawn(<>Overdue<FactDot />Due May 8</>))).toEqual([" · "]);
  });

  it("is one element, so a button or a pill takes the words and dots as one item", () => {
    const only = (node: React.ReactNode) => [...drawn(node).childNodes].map((child) => (child as Element).className);
    expect(only(<T id="tasks.checklist.done" values={{ count: 1 }}>{"Done · {count}"}</T>)).toEqual(["fact-text"]);
    expect(only(joined(["Rental", "Ivory"]))).toEqual(["fact-text"]);
  });

  it("leaves a text without one, and a list with another separator, as they are", () => {
    expect(gluedDots("No due date")).toBe("No due date");
    expect(glued(drawn(joined(["Mon", "Tue"], ", ")))).toEqual([]);
  });
});
