import { ChevronRight } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { useCardFold } from "./card-fold";
import "./fold-group.css";

// A part of a long list on a phone that folds to one line: its name and how much
// it holds. `remember` keeps the person's choice on their device, where a card's
// fold is kept (card-fold.tsx); without it the group starts as `defaultOpen`
// says each time.
export type FoldMemory = { userId: string | null; pageKey: string; cardKey: string };

export function FoldGroup({ title, count, defaultOpen = false, remember, openFor = null, keep = false, level = 3, className, children }: {
  title: ReactNode;
  count?: ReactNode;
  defaultOpen?: boolean;
  remember?: FoldMemory;
  // Why it is open whatever the person chose: a search, or the id of what a link
  // points to. Their choice stays as it was, and they can still fold it.
  openFor?: string | null;
  // The content stays on the page, unseen, while folded (a form being filled in).
  keep?: boolean;
  // Its heading's level on the page.
  level?: 3 | 4;
  className?: string;
  children: ReactNode;
}) {
  const body = useId();
  const [folded, , setFolded] = useCardFold({ userId: remember?.userId ?? null, pageKey: remember?.pageKey ?? "", cardKey: remember?.cardKey ?? "", defaultOpen });
  const [closedFor, setClosedFor] = useState<string | null>(null);
  if (openFor === null && closedFor !== null) setClosedFor(null);
  const asked = openFor !== null && openFor !== closedFor;
  const open = asked || !folded;
  const Heading = `h${level}` as const;
  const toggle = () => {
    if (asked) setClosedFor(openFor);
    if (!asked || !folded) setFolded(open);
  };
  return (
    <div className={["fold-group", className].filter(Boolean).join(" ")}>
      <Heading className="fold-group__heading">
        <button type="button" className="fold-group__toggle" aria-expanded={open} aria-controls={body} onClick={toggle}>
          <ChevronRight size={16} aria-hidden="true" className={open ? "is-open" : undefined} />
          <span className="fold-group__title">{title}</span>{count !== undefined && <> <span className="fold-group__count">{count}</span></>}
        </button>
      </Heading>
      <div id={body} hidden={!open}>{(open || keep) && children}</div>
    </div>
  );
}
