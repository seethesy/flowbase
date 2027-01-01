import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Dropdown } from "../components/ui/Dropdown";
import { Button, LoadingSkeleton, Section, ErrorText } from "../components/shared";
import { activeRoleKeys, isAdminRole } from "../../shared/access";
import {
  areas,
  levelLabels,
  levelsFor,
  permissionsSchema,
  setPolicyMatrix,
  type AreaKey,
  type Level,
  type Matrix,
} from "../../shared/role-permissions";
import { request } from "../services/core";
import { roleLabel } from "../services/users";
import { useResource } from "./useResource";
import { usePermissions } from "./permissions";
import { T } from "./copy";
import { LayoutRow } from "./live-edit/layout-row";
import "./roles-permissions.css";
import { RoleManager } from "./role-manager";

// Roles & access, cards on Company settings › Staff: the roles, and a grid of
// areas × roles, each cell a colored pill dropdown (None / Read / Own / Write).
// The grid is a draft (PermissionsEditor, around the tab's page grid) behind a
// sticky bar until Save; Admin's and Software Engineer's columns are locked.
// Admin configuration chrome, so its wording isn't wrapped in <T> (like the
// live-edit chrome in src/app); the card titles are.

// Every assignable role, custom ones too, in the Admin's order.
type Role = string;

// The shared pill, a tone per level.
const levelTone: Record<string, string> = { none: "neutral", read: "info", own: "warning", write: "success" };
const pillClass = (level: string) => `pill pill--${levelTone[level] ?? "neutral"} perm-pill perm-pill--${level}`;

type Editor = {
  matrix: Matrix | null;
  setLevel: (role: Role, area: AreaKey, level: Level) => void;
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

// The area grid's draft, its messages and the Save bar. Renders its children
// alone for anyone who can't edit permissions.
export function PermissionsEditor({ children }: { children: ReactNode }) {
  return useCanEditPermissions() ? <Loaded>{children}</Loaded> : <>{children}</>;
}

function Loaded({ children }: { children: ReactNode }) {
  const loaded = useResource(["permissions", "editor"], () => request(permissionsSchema, "/api/permissions"));
  const [matrix, setMatrix] = useState<Matrix | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (loaded.data) setMatrix(loaded.data.matrix);
  }, [loaded.data]);
  const { reload } = loaded;
  const editor = useMemo<Editor>(() => ({
    matrix,
    setLevel: (role, area, level) =>
      setMatrix((current) => current && { ...current, [role]: { ...current[role], [area]: level } }),
    reload,
  }), [matrix, reload]);
  const saved = loaded.data?.matrix;
  const dirty = !!matrix && !!saved && JSON.stringify(matrix) !== JSON.stringify(saved);

  const discard = () => {
    if (!saved) return;
    setMatrix(saved);
    setError("");
    setNotice("");
  };

  const save = async () => {
    if (!matrix || !dirty) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const result = await request(permissionsSchema, "/api/permissions", "PUT", { matrix });
      setPolicyMatrix(result.matrix);
      reload();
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
