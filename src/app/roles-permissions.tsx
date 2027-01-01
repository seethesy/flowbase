import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Dropdown } from "../components/ui/Dropdown";
import { Button, LoadingSkeleton, Section, ErrorText, usePhone } from "../components/shared";
import { activeRoleKeys, followsAdmin, isAdminRole, rolesInclude } from "../../shared/access";

// Every assignable role, custom ones too, in the Admin's order.
type Role = string;
import { cardTitle, layoutItemGone, type LayoutBlock, type LayoutDoc } from "../../shared/layout";
import {
  areas,
  cardShown,
  dashboardCards,
  DASHBOARD_PAGE_KEY,
  levelLabels,
  levelsFor,
  permissionsSchema,
  setPolicyMatrix,
  type AreaKey,
  type Level,
  type Matrix,
} from "../../shared/role-permissions";
import { adminAlwaysSees, setNavHidden, type NavHidden } from "../../shared/nav-visibility";
import { navVisibilitySchema } from "../../shared/nav-visibility-schema";
import { layoutApi } from "../services/layout";
import { request } from "../services/core";
import { roleLabel } from "../services/users";
import { useResource } from "./useResource";
import { usePermissions } from "./permissions";
import { codeDefault, withBuiltins, type BuiltinBlock } from "./live-edit/layout-state";
import { layoutQueryKey, T } from "./copy";
import { LayoutRow } from "./live-edit/layout-row";
import { queryClient } from "./queryClient";
import { arrangedGroups, groupPlaces, isOneTab, type NavGroup, type NavTab } from "./navigation";
import { NavigationByRole } from "./navigation-by-role";
import { headingBlocked, keyOf, tabBlocked, withCell } from "./live-edit/nav-visibility-editor";
import { RoundCheck } from "../components/ui/round-check";
import "./roles-permissions.css";
import { RoleManager } from "./role-manager";

// Roles & permissions, cards on Company settings › Staff since a
// grid of areas × roles, each cell a colored pill dropdown (None / Read / Own /
// Write), a grid for which roles see each dashboard and custom card, and one for
// the sidebar. The three grids share one draft (PermissionsEditor, around the
// tab's page grid) behind a sticky bar until Save; Admin's and Software
// Engineer's columns are locked.
// Admin configuration chrome, so its wording isn't wrapped in <T> (like the
// live-edit chrome in src/app); the card titles are.

// The shared pill, a tone per level.
const levelTone: Record<string, string> = { none: "neutral", read: "info", own: "warning", write: "success" };
const pillClass = (level: string) => `pill pill--${levelTone[level] ?? "neutral"} perm-pill perm-pill--${level}`;
const dashboardBuiltins: BuiltinBlock[] = dashboardCards.map((card) => ({
  id: card.key,
  name: card.label,
  w: 6,
  h: 12,
}));

// Which roles see each card: block id -> roles (absent = every role).
type CardRoles = Record<string, Role[] | undefined>;
type CardRow = { id: string; name: string };

function cardRows(doc: LayoutDoc | null): CardRow[] {
  const custom = (doc?.blocks ?? []).flatMap((block) =>
    block.kind === "card" && !layoutItemGone(block) ? [{ id: block.id, name: cardTitle(block.card) || "Card" }] : [],
  );
  return [...dashboardCards.filter((card) => !doc?.blocks.some((block) => block.id === card.key && layoutItemGone(block))).map((card) => ({ id: card.key, name: card.label })), ...custom];
}
function cardRolesOf(doc: LayoutDoc | null): CardRoles {
  const result: CardRoles = {};
  for (const block of doc?.blocks ?? [])
    if (block.kind === "builtin" || block.kind === "card") result[block.id] = block.visibleTo;
  return result;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

type Editor = {
  matrix: Matrix | null;
  setLevel: (role: Role, area: AreaKey, level: Level) => void;
  rows: CardRow[];
  cards: CardRoles;
  toggleCard: (id: string, role: Role, shown: boolean) => void;
  nav: NavHidden | null;
  setNav: (next: NavHidden) => void;
  reload: () => void;
};
const EditorContext = createContext<Editor | null>(null);
const useEditor = () => {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("A permissions card must sit inside PermissionsEditor.");
  return editor;
};

// Only Admin and Software Engineer edit roles and permissions.
export function useCanEditPermissions() {
  const { can, actor } = usePermissions();
  return isAdminRole(actor?.role) && can("users.manage");
}

// The permissions cards' shared draft, its messages and the Save bar. Renders
// its children alone for anyone who can't edit permissions.
export function PermissionsEditor({ children }: { children: ReactNode }) {
  return useCanEditPermissions() ? <Loaded>{children}</Loaded> : <>{children}</>;
}

function Loaded({ children }: { children: ReactNode }) {
  const loaded = useResource(["permissions", "editor"], async () => {
    const [{ matrix }, layout, { hidden }] = await Promise.all([
      request(permissionsSchema, "/api/permissions"),
      layoutApi.get(DASHBOARD_PAGE_KEY),
      request(navVisibilitySchema, "/api/permissions/navigation"),
    ]);
    return { matrix, doc: layout?.layout ?? null, hidden };
  });
  const [matrix, setMatrix] = useState<Matrix | null>(null);
  const [cards, setCards] = useState<CardRoles>({});
  const [nav, setNav] = useState<NavHidden | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!loaded.data) return;
    setMatrix(loaded.data.matrix);
    setCards(cardRolesOf(loaded.data.doc));
    setNav(loaded.data.hidden);
  }, [loaded.data]);
  const rows = useMemo(() => cardRows(loaded.data?.doc ?? null), [loaded.data]);
  const { reload } = loaded;
  const editor = useMemo<Editor>(() => ({
    matrix,
    setLevel: (role, area, level) =>
      setMatrix((current) => current && { ...current, [role]: { ...current[role], [area]: level } }),
    rows,
    cards,
    toggleCard: (id, role, shown) =>
      setCards((current) => {
        const list = current[id];
        const base = activeRoleKeys().filter((r) => !list || rolesInclude(list, r));
        const next = shown ? activeRoleKeys().filter((r) => r === role || base.includes(r)) : base.filter((r) => r !== role);
        return { ...current, [id]: next.length === activeRoleKeys().length ? undefined : next };
      }),
    nav,
    setNav,
    reload,
  }), [matrix, rows, cards, nav, reload]);

  const savedMatrix = loaded.data?.matrix;
  const savedCards = cardRolesOf(loaded.data?.doc ?? null);
  const matrixDirty = !!matrix && !!savedMatrix && !sameJson(matrix, savedMatrix);
  const cardsDirty = rows.some((row) => !sameJson(cards[row.id], savedCards[row.id]));
  const navDirty = !!nav && !!loaded.data && !sameJson(nav, loaded.data.hidden);
  const dirty = matrixDirty || cardsDirty || navDirty;

  const discard = () => {
    if (!loaded.data) return;
    setMatrix(loaded.data.matrix);
    setCards(cardRolesOf(loaded.data.doc));
    setNav(loaded.data.hidden);
    setError("");
    setNotice("");
  };

  const save = async () => {
    if (!matrix || !loaded.data) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      if (matrixDirty) {
        const result = await request(permissionsSchema, "/api/permissions", "PUT", { matrix });
        setPolicyMatrix(result.matrix);
      }
      if (cardsDirty) {
        const doc = loaded.data.doc;
        // The dashboard.s page grid, saved as version 3.
        const base: LayoutDoc = doc ? withBuiltins(doc, dashboardBuiltins) : codeDefault(dashboardBuiltins);
        const blocks = base.blocks.map(
          (block): LayoutBlock => (block.kind === "text" ? block : { ...block, visibleTo: cards[block.id] }),
        );
        await layoutApi.save(DASHBOARD_PAGE_KEY, { ...base, blocks });
        await queryClient.invalidateQueries({ queryKey: layoutQueryKey(DASHBOARD_PAGE_KEY) });
      }
      if (navDirty && nav) {
        const result = await request(navVisibilitySchema, "/api/permissions/navigation", "PUT", { hidden: nav });
        setNavHidden(result.hidden);
      }
      loaded.reload();
      setNotice("Permissions saved. They apply from each person's next request.");
      // Show it in this browser now: other screens read `can` on render.
      window.dispatchEvent(new Event("flowbase:policy-changed"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save. Please retry.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <EditorContext.Provider value={editor}>
      <ErrorText message={loaded.error} />
      {children}
      <ErrorText message={error} />
      {notice && <p role="status">{notice}</p>}
      {dirty && (
        <div className="perm-save-bar" role="region" aria-label="Unsaved Changes">
          <span>You have unsaved changes.</span>
          <Button variant="outline" onClick={discard} disabled={saving}>
            Discard
          </Button>
          <Button shortcut="save" onClick={() => void save()} disabled={saving}>
            {saving ? "Saving…" : "Save Permissions"}
          </Button>
        </div>
      )}
    </EditorContext.Provider>
  );
}

export function RolesCard() {
  return <RoleManager onChanged={useEditor().reload} />;
}

export function AreaPermissionsCard() {
  const { matrix, setLevel } = useEditor();
  return (
    <Section title={<T id="roles-permissions.areas.areas">Areas</T>} collapsible>
      <LayoutRow rowKey="areas.hint"><p className="muted"><T id="roles-permissions.areas.hint">None hides the area. Read lets a role view every record. Own lets a role work only on records assigned to them. Write lets a role change every record. Admin and Software Engineer always have Write.</T></p></LayoutRow>
      {!matrix ? <LoadingSkeleton /> : (
        <div className="table-scroll">
          <table className="perm-grid table-sticky-first" aria-label="Area Permissions By Role">
            <thead>
              <tr>
                <th scope="col">Area</th>
                {activeRoleKeys().filter((role) => matrix[role]).map((role) => (
                  <th scope="col" key={role}>
                    {roleLabel(role)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {areas.map((area) => (
                <tr key={area.key}>
                  <th scope="row">{area.label}</th>
                  {activeRoleKeys().filter((role) => matrix[role]).map((role) => (
                    <td key={role}>
                      {isAdminRole(role) ? (
                        <span
                          className={pillClass("write")}
                          aria-label={`${area.label} for ${roleLabel(role)}: Write, locked`}
                        >
                          {levelLabels.write}
                        </span>
                      ) : (
                        <Dropdown
                          variant="pill"
                          aria-label={`${area.label} for ${roleLabel(role)}`}
                          value={matrix[role][area.key]}
                          pill={pillClass}
                          options={levelsFor(area).map((option) => ({ value: option, label: levelLabels[option] }))}
                          onValueChange={(next) => setLevel(role, area.key, next as Level)}
                        />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

export function CardVisibilityCard() {
  const { matrix, rows, cards, toggleCard } = useEditor();
  return (
    <Section title={<T id="roles-permissions.cards.dashboard-and-custom-cards">Dashboard and Custom Cards</T>} collapsible>
      <LayoutRow rowKey="cards.hint"><p className="muted"><T id="roles-permissions.cards.hint">A card shows only to the roles marked Visible, and only if the role can also read the area it comes from.</T></p></LayoutRow>
      {!matrix ? <LoadingSkeleton /> : (
        <div className="table-scroll">
          <table className="perm-grid table-sticky-first" aria-label="Card Visibility By Role">
            <thead>
              <tr>
                <th scope="col">Card</th>
                {activeRoleKeys().map((role) => (
                  <th scope="col" key={role}>
                    {roleLabel(role)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <th scope="row">{row.name}</th>
                  {activeRoleKeys().map((role) => (
                    <td key={role}>
                      {followsAdmin(cards[row.id], role) ? (
                        <span
                          className={pillClass("write")}
                          title="Sees what Admin sees"
                          aria-label={`${row.name} for ${roleLabel(role)}: Visible, locked`}
                        >
                          Visible
                        </span>
                      ) : <Dropdown
                        variant="pill"
                        aria-label={`${row.name} for ${roleLabel(role)}`}
                        value={cardShown(cards[row.id], role) ? "visible" : "hidden"}
                        pill={(value) => pillClass(value === "visible" ? "write" : "none")}
                        options={[
                          { value: "visible", label: "Visible" },
                          { value: "hidden", label: "Hidden" },
                        ]}
                        onValueChange={(next) => toggleCard(row.id, role, next === "visible")}
                      />}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

export function NavigationVisibilityCard() {
  const { nav, setNav } = useEditor();
  return <NavigationSection hidden={nav} onChange={setNav} />;
}

// Which roles see each sidebar heading and tab: headings with their
// tabs under them, a checkbox per role. Unchecking a heading hides every tab
// under it. A cell the role can't reach anyway is disabled with the reason.
function NavigationSection({ hidden, onChange }: { hidden: NavHidden | null; onChange: (next: NavHidden) => void }) {
  const phone = usePhone();
  const cellState = (hidden: NavHidden, group: NavGroup, tab: NavTab | undefined, role: Role) => {
    const always = adminAlwaysSees(role, keyOf(group, tab));
    const headingOff = !always && !!tab && (hidden[role] ?? []).includes(group.copyId);
    const blocked = headingOff ? `${group.name} is hidden` : tab ? tabBlocked(group, tab, role) : headingBlocked(group, role);
    const shown = !headingOff && !(hidden[role] ?? []).includes(keyOf(group, tab));
    return { always, blocked, checked: shown && !blocked };
  };
  const cell = (hidden: NavHidden, group: NavGroup, tab: NavTab | undefined, role: Role) => {
    const name = tab ? `${group.name} › ${tab.name}` : group.name;
    const { always, blocked, checked } = cellState(hidden, group, tab, role);
    return (
      <span className="perm-nav-cell" title={always ? `Always shown to ${roleLabel(role)}` : (blocked ?? undefined)}>
        <RoundCheck
          aria-label={`${name} for ${roleLabel(role)}`}
          checked={checked}
          disabled={always || !!blocked}
          onChange={(event) => onChange(withCell(hidden, role, keyOf(group, tab), event.target.checked))}
        />
        {/* the reason is the cell's tip (and read aloud), so the
            grid keeps every role's column in view at 1280px. */}
        {(always || blocked) && <small className="sr-only">{always ? `Always shown to ${roleLabel(role)}` : blocked}</small>}
      </span>
    );
  };
  const groups = arrangedGroups().filter((group) => !group.fixed);
  return (
    <Section title={<T id="roles-permissions.navigation.navigation">Navigation</T>} collapsible>
      <LayoutRow rowKey="navigation.hint"><p className="muted"><T id="roles-permissions.navigation.hint">Choose which roles see each sidebar heading and tab. A role sees a tab only if it is checked here and the role can open it. This only hides navigation: it isn't a security boundary, and what a role can read or write still follows the areas above. Only the photos of Bar Inventory are closed to a role that doesn't see that page. Hiding something from Admin hides it in Admin's normal view only: live edit always shows everything to Admin, and Settings, Company Settings and its Navigation tab can't be hidden.</T></p></LayoutRow>
      {!hidden ? <LoadingSkeleton /> : phone ? <NavigationByRole groups={groups} cell={(group, tab, role) => cell(hidden, group, tab, role)}
        sees={(group, tab, role) => { const { always, checked } = cellState(hidden, group, tab, role); return always || checked; }} /> : <div className="table-scroll">
        <table className="perm-grid perm-nav-grid table-sticky-first" aria-label="Navigation By Role">
          <thead>
            <tr>
              <th scope="col">Heading or Tab</th>
              {activeRoleKeys().map((role) => (
                <th scope="col" key={role}>
                  {roleLabel(role)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.flatMap((group) => [
              <tr key={group.copyId} className="perm-nav-heading">
                <th scope="row">{group.name}</th>
                {activeRoleKeys().map((role) => (
                  <td key={role}>{cell(hidden, group, undefined, role)}</td>
                ))}
              </tr>,
              ...(isOneTab(group) ? [] : groupPlaces(group)).map((tab) => (
                <tr key={keyOf(group, tab)}>
                  <th scope="row" className="perm-nav-tab">
                    {tab.name}
                    {group.pages?.includes(tab) && <small className="muted"> (no tab)</small>}
                  </th>
                  {activeRoleKeys().map((role) => (
                    <td key={role}>{cell(hidden, group, tab, role)}</td>
                  ))}
                </tr>
              )),
            ])}
          </tbody>
        </table>
      </div>}
    </Section>
  );
}
