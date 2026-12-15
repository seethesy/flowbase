import { createContext, useContext, useId, type ReactNode } from "react";
import { layoutTables, type TableConfig } from "../../../shared/layout";
import { useCardTitle } from "./card-title-context";
import { repeatsTitle, usePageTitleText } from "./page-title";

// A built-in table's header bar, its name. Kept out of
// table-layout.tsx so a table with no saved layout draws it without loading
// the field registry or the Columns editor. The bar is the first
// line inside the table's own card (TableCardHead): its name on the left, then
// Search and the table's actions (Export CSV) on the right.

// The Search box of the DataTable drawn inside, on the bar's right;
// null when the table shows none.
export const TableSearchContext = createContext<ReactNode>(null);

// The bar's name for the card's head: its id (it labels the table's group) and
// the name, or null when the name isn't shown.
const TableBarContext = createContext<{ id: string; name: string | null } | null>(null);

// The bar's default name: the table's own (its page's list name), else "Table".
export const defaultTableTitle = (tableKey: string) => layoutTables[tableKey]?.title ?? "Table";

// The bar for one table: its saved name, else `title` (a name the code knows),
// else the default. It shows unless hidden, and starts hidden when the page
// title already says its name. In a card whose heading
// already names the table (a Section, a built-in card), that heading is its
// title: the bar shows only its tools, and `inCard` says so to the editor.
export function useTableTitle(tableKey: string, config: TableConfig | undefined, title?: string) {
  const cardTitle = useCardTitle();
  const id = useId();
  const known = Boolean(layoutTables[tableKey]);
  const inCard = cardTitle !== null;
  const fallback = title ?? (cardTitle || defaultTableTitle(tableKey));
  const name = inCard ? fallback : config?.title?.trim() || fallback;
  const pageTitle = usePageTitleText();
  const shownByDefault = !inCard && !repeatsTitle(name, pageTitle);
  const shown = known && !inCard && (config?.titleHidden === undefined ? shownByDefault : !config.titleHidden);
  // The group is named by the bar's name; hidden, the name still labels it for
  // a screen reader. In a card, the card's heading names it.
  const titled = (node: ReactNode): ReactNode =>
    known ? (
      inCard ? (
        <TableBarContext.Provider value={{ id, name: null }}>{node}</TableBarContext.Provider>
      ) : (
        <div className="layout-table-titled" role="group" {...(shown ? { "aria-labelledby": id } : { "aria-label": name })}>
          <TableBarContext.Provider value={{ id, name: shown ? name : null }}>{node}</TableBarContext.Provider>
        </div>
      )
      // Not a layout table: no name, nor one of a table around it.
    ) : <TableBarContext.Provider value={null}>{node}</TableBarContext.Provider>;
  return { name, fallback, shown, shownByDefault, inCard, titled };
}

// The bar around a table rendered without its layout chrome.
export function TableTitled({ tableKey, config, children }: { tableKey: string; config: TableConfig | undefined; children: ReactNode }) {
  return <>{useTableTitle(tableKey, config).titled(children)}</>;
}

// The first line inside a table's card: its name (when shown), its
// Search box and `children` (its actions: the Columns editor, Export CSV).
// Empty, it takes no room (CSS :empty).
export function TableCardHead({ children }: { children?: ReactNode }) {
  const bar = useContext(TableBarContext);
  const search = useContext(TableSearchContext);
  const named = Boolean(bar?.name);
  return (
    <div className={named ? "table-card-head layout-table-bar" : "table-card-head layout-table-bar layout-table-bar--search"}>
      {named && <span className="layout-table-title" id={bar!.id}>{bar!.name}</span>}
      {search}
      {children}
    </div>
  );
}
