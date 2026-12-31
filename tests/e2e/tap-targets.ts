// What a finger can't hit easily on the page: every button, link, checkbox,
// switch, tab, chip and menu line whose target is under 44px, unless the next
// one is too near for that and it has 24px, and 8px to that one. Two targets
// that lie over each other are named too. Each line has the role, the name and
// the size, so one run shows them all.
//
// A target is what the browser gives a touch to, not the drawing: a label and
// an unseen layer around a small drawing count, and a part that something
// covers doesn't. Left out are links inside a sentence, fields to type in, and
// what nobody can press (hidden, disabled, aria-hidden, off the screen).
//
// It runs in the page (page.evaluate), so it uses nothing from outside itself.
// `within` names only what is inside one part of the page, e.g. an open menu.
export function smallTargets(within = "body"): string[] {
  const FULL = 44, LEAST = 24, APART = 8;
  const TARGET = "button, a[href], summary, input, select, textarea, [role='button'], [role='link'], [role='checkbox'], [role='switch'], [role='radio'], [role='tab'], [role='combobox'], [role='option'], [role^='menuitem']";
  const TYPED = "textarea, input:not([type='checkbox'], [type='radio'], [type='button'], [type='submit'], [type='reset'], [type='file'], [type='range'], [type='color'])";

  const shown = (element: Element) => {
    const { visibility, display } = getComputedStyle(element);
    return visibility === "visible" && display !== "none" && element.getClientRects().length > 0;
  };
  const targets = new Set<Element>([...document.querySelectorAll(TARGET)].filter((element) =>
    !element.matches(":disabled, [aria-disabled='true'], [type='hidden']") && !element.closest("[aria-hidden='true'], [inert]") && shown(element)));

  // The target a touch at a point reaches: the innermost one around what is
  // drawn there, or the one its label belongs to.
  const reached = (x: number, y: number): Element | null => {
    for (let hit = document.elementFromPoint(x, y); hit; hit = hit.parentElement) {
      if (targets.has(hit)) return hit;
      const control = hit instanceof HTMLLabelElement ? hit.control : null;
      if (control && targets.has(control)) return control;
    }
    return null;
  };
  const related = (one: Element, other: Element) => one.contains(other) || other.contains(one);

  const labels = (element: Element) => [...((element as HTMLInputElement).labels ?? [])];
  const words = (element: Element | null) => element?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  const said = (element: Element) => {
    const by = (element.getAttribute("aria-labelledby") ?? "").split(" ").map((id) => words(document.getElementById(id))).join(" ").trim();
    const name = by || element.getAttribute("aria-label") || labels(element).map(words).join(" ") || words(element) || element.getAttribute("title") || element.className;
    const tags: Record<string, string> = { A: "link", SELECT: "combobox", INPUT: (element as HTMLInputElement).type };
    return `${element.getAttribute("role") ?? tags[element.tagName] ?? "button"} "${name.slice(0, 60)}"`;
  };

  // A link in running text: words that are no target flow around it.
  const inSentence = (element: Element) => {
    if (getComputedStyle(element).display !== "inline") return false;
    let block = element.parentElement!;
    while (getComputedStyle(block).display === "inline" && block.parentElement) block = block.parentElement;
    const texts = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const parent = texts.currentNode.parentElement!;
      if (/[\p{L}\d]/u.test(texts.currentNode.nodeValue ?? "") && !parent.closest(TARGET) && shown(parent)) return true;
    }
    return false;
  };

  type Sides = { left: number; right: number; top: number; bottom: number };
  // The target around a point, as far as a full one would go each way.
  const around = (element: Element, x: number, y: number): Sides => {
    const reach = (dx: number, dy: number) => {
      let far = 0;
      while (far < FULL && reached(x + dx * (far + 1), y + dy * (far + 1)) === element) far += 1;
      return far;
    };
    return { left: x - reach(-1, 0), right: x + reach(1, 0) + 1, top: y - reach(0, -1), bottom: y + reach(0, 1) + 1 };
  };
  // The first other target past one of its edges, and how far off it is.
  // `aside` looks as far past the edge's ends too.
  const beside = (element: Element, box: Sides, dx: number, dy: number, far: number, aside = 0) => {
    const along = (from: number, to: number) => aside ? [from - aside, to + aside] : [0.1, 0.5, 0.9].map((part) => from + (to - from) * part);
    for (let gap = 0; gap < far; gap += 1) {
      for (const at of dx ? along(box.top, box.bottom) : along(box.left, box.right)) {
        const other = reached(
          dx < 0 ? box.left - 1 - gap : dx > 0 ? box.right + gap : at,
          dy < 0 ? box.top - 1 - gap : dy > 0 ? box.bottom + gap : at,
        );
        if (other && other !== element && !related(element, other)) return { other, gap };
      }
    }
    return null;
  };
  // A part of the element that a box around it cuts off isn't drawn.
  const cutOff = (element: Element, x: number, y: number) => {
    for (let box = element.parentElement; box; box = box.parentElement) {
      const { left, right, top, bottom } = box.getBoundingClientRect();
      if ((x < left || x > right || y < top || y > bottom) && /hidden|clip|auto|scroll/.test(getComputedStyle(box).overflow)) return true;
    }
    return false;
  };
  // Another target over an edge of what this one draws. One drawn inside it, as
  // a field's × is, belongs there.
  const over = (element: Element, drawn: DOMRect) => {
    for (const [part, share] of [[0.5, 0], [0.5, 1], [0, 0.5], [1, 0.5]]) {
      const [x, y] = [drawn.left + 1 + (drawn.width - 2) * part, drawn.top + 1 + (drawn.height - 2) * share];
      const other = reached(x, y);
      if (!other || other === element || related(element, other) || cutOff(element, x, y)) continue;
      const its = other.getBoundingClientRect();
      if (its.left < drawn.left - 1 || its.right > drawn.right + 1 || its.top < drawn.top - 1 || its.bottom > drawn.bottom + 1) return other;
    }
    return null;
  };

  const problems = new Set<string>();
  for (const element of targets) {
    if (!element.closest(within) || inSentence(element)) continue;
    element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const drawn = element.getBoundingClientRect();
    const [across, down] = [drawn.left + drawn.width / 2, drawn.top + drawn.height / 2];
    if (across < 0 || across > innerWidth || down < 0 || down > innerHeight) continue;
    const above = drawn.width > 2 && drawn.height > 2 ? over(element, drawn) : null;
    if (above) problems.add(`${said(element)} is partly under ${said(above)}`);
    if (element.matches(TYPED)) continue;

    const middle = [element, ...labels(element)].flatMap((part) => [...part.getClientRects()].slice(0, 1))
      .map((rect) => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }))
      .find(({ x, y }) => reached(x, y) === element);
    if (!middle) {
      // Drawn for a screen reader only: there is nothing to press.
      if (drawn.width <= 1 || drawn.height <= 1) continue;
      problems.add(`${said(element)} can't be pressed at its middle`);
      continue;
    }
    const box = around(element, middle.x, middle.y);
    const [width, height] = [box.right - box.left, box.bottom - box.top];
    const size = `${said(element)} is ${Math.round(width < FULL ? width : Math.max(FULL, drawn.width))}×${Math.round(height < FULL ? height : Math.max(FULL, drawn.height))}`;
    for (const [side, dx, dy] of [[width, 1, 0], [height, 0, 1]] as const) {
      if (side >= FULL) continue;
      const both = (aside?: number) => [-1, 1].map((way) => beside(element, box, way * dx, way * dy, APART + FULL - side, aside)).filter((each) => each !== null);
      const next = both();
      const close = next.find(({ gap }) => gap < APART);
      if (close) problems.add(`${size}, ${close.gap}px from ${said(close.other)}`);
      else if (side < LEAST || !(next.length || both(FULL / 2).length)) problems.add(size);
    }
  }
  return [...problems];
}
