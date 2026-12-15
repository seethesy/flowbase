import { useState } from "react";
import { Plus, X } from "lucide-react";
import {
  categoryFilterValue,
  groupSkills,
  skillFilterValue,
  SKILL_NOTE_MAX,
  type Skill,
  type SkillCatalog,
  type StaffSkill,
} from "../../../shared/skills";
import type { StaffMember } from "../../../shared/staff";
import { T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { Button, ErrorText, Section } from "../../components/shared";
import { recordEditActions } from "../../components/shared/record-edit";
import { Dropdown, type DropdownOption } from "../../components/ui/Dropdown";
import { refreshSkills, skillsApi, useSkillCatalog } from "../../services/skills";
import "./skills.css";

// Staff skills: the staff page's Skills card, the chips the
// directory and the person picker show, and the skill filter's options.

// One skill as a chip; archived skills are greyed.
export function SkillChip({ skill, title, onRemove, removeLabel }: {
  skill: { name: string; archived?: boolean };
  title?: string;
  onRemove?: () => void;
  removeLabel?: string;
}) {
  return (
    <span className={`skill-chip${skill.archived ? " is-archived" : ""}${onRemove ? " is-held" : ""}`} title={title}>
      {skill.name}
      {onRemove && (
        <button type="button" className="skill-chip-remove" aria-label={removeLabel ?? `Remove ${skill.name}`} onClick={onRemove}>
          <X size={12} aria-hidden="true" />
        </button>
      )}
    </span>
  );
}

// The directory's Skills cell: up to three chips, then "+N".
export function SkillChips({ skills, max = 3 }: { skills: readonly StaffSkill[]; max?: number }) {
  if (!skills.length) return <>—</>;
  const shown = skills.slice(0, max);
  const more = skills.length - shown.length;
  return (
    <span className="skill-chips" title={skills.map((skill) => skill.name).join(", ")}>
      {shown.map((skill) => <SkillChip key={skill.id} skill={skill} />)}
      {more > 0 && <span className="skill-chip is-more">+{more}</span>}
    </span>
  );
}

// The skill filter's choices: each category ("Bar (any)") and each active
// skill under its category.
export function skillFilterOptions(catalog: SkillCatalog | undefined, anyLabel: (category: string) => string): DropdownOption[] {
  if (!catalog) return [];
  const active = catalog.categories.filter((category) => !category.archived);
  const skills = catalog.skills.filter((skill) => !skill.archived);
  return groupSkills(active, skills).flatMap(({ category, skills: inCategory }) => [
    { value: categoryFilterValue(category.id), label: anyLabel(category.name), group: category.name },
    ...inCategory.map((skill) => ({ value: skillFilterValue(skill.id), label: skill.name, group: category.name })),
  ]);
}

// Active skills as dropdown options grouped by category (bulk Add skill).
export function skillOptions(catalog: SkillCatalog | undefined, only?: (skill: Skill) => boolean): DropdownOption[] {
  if (!catalog) return [];
  const skills = catalog.skills.filter((skill) => (only ? only(skill) : !skill.archived));
  return groupSkills(catalog.categories, skills).flatMap(({ category, skills: inCategory }) =>
    inCategory.map((skill) => ({ value: skill.id, label: skill.name, group: category.name })));
}

type Held = { skillId: string; note: string };

// The staff page's Skills card (block staff-skills): the person's skills as
// chips grouped by category. Admins (staff.skills.write) press Edit to add
// skills (the "+" chips, narrowed by the search box), remove them (✕), note
// each one, and type a new skill with its category, which adds it to the list
// too. Nobody else has Edit, on their own profile neither.
export function StaffSkillsCard({ member, hidden, onChanged }: {
  member: StaffMember;
  // Another card of the page is being edited.
  hidden?: boolean;
  onChanged: (skills: StaffSkill[]) => void;
}) {
  const { can } = usePermissions();
  const writes = can("staff.skills.write");
  const catalog = useSkillCatalog();
  const [draft, setDraft] = useState<Held[] | null>(null);
  const [query, setQuery] = useState("");
  const [newName, setNewName] = useState("");
  const [newCategory, setNewCategory] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const findPlaceholder = useCopy("staff.skills.find.placeholder", "Find a skill");
  const newPlaceholder = useCopy("staff.skills.new.placeholder", "New skill, e.g. Photography");
  const notePlaceholder = useCopy("staff.skills.note.placeholder", "Note, e.g. certified until 2027-06");
  const held = member.skills;
  const editing = draft !== null;
  const dirty = editing && JSON.stringify(draft) !== JSON.stringify(held.map(({ id, note }) => ({ skillId: id, note })));
  const categories = catalog.data?.categories ?? [];
  const activeCategories = categories.filter((category) => !category.archived);
  const byId = new Map((catalog.data?.skills ?? []).map((skill) => [skill.id, skill]));
  const heldIds = new Set((draft ?? []).map((row) => row.skillId));
  const start = () => {
    setDraft(held.map(({ id, note }) => ({ skillId: id, note })));
    setError(""); setQuery(""); setNewName("");
    setNewCategory(activeCategories[0]?.id ?? "");
  };
  const save = async () => {
    if (!draft) return;
    setSaving(true); setError("");
    try {
      onChanged(await skillsApi.setStaffSkills(member.id, { skills: draft }));
      setDraft(null);
      void refreshSkills();
    } catch (cause) { setError((cause as Error).message); } finally { setSaving(false); }
  };
  const addNew = async () => {
    const name = newName.trim();
    if (!name) return setError("Enter a skill.");
    if (!newCategory) return setError("Pick a category.");
    setSaving(true); setError("");
    try {
      const skill = await skillsApi.add(name, newCategory);
      setDraft((rows) => [...(rows ?? []), { skillId: skill.id, note: "" }]);
      setNewName("");
      await catalog.refresh();
    } catch (cause) { setError((cause as Error).message); } finally { setSaving(false); }
  };
  const action = writes && !hidden ? recordEditActions({
    editing, dirty, saving, onEdit: start, onSave: () => void save(), onCancel: () => setDraft(null),
  }) : null;

  // Read: the person's skills by category.
  if (!editing) {
    const groups = groupSkills(categories, held.map((skill) => ({ ...skill, sortOrder: byId.get(skill.id)?.sortOrder ?? 0 })));
    return (
      <Section title={<T id="staff.skills.title">Skills</T>} action={action}>
        {groups.length ? (
          <dl className="skill-groups">
            {groups.map(({ category, skills }) => (
              <div key={category.id} className="skill-group">
                <dt>{category.name}</dt>
                <dd className="skill-chips">
                  {skills.map((skill) => (
                    <span key={skill.id} className="skill-chip-with-note">
                      <SkillChip skill={skill} title={skill.archived ? "Archived skill" : undefined} />
                      {skill.note && <small className="skill-note">{skill.note}</small>}
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        ) : <p className="muted"><T id="staff.skills.none">No skills yet.</T></p>}
      </Section>
    );
  }

  // Edit: held chips with ✕ and "+" chips for the rest, by category.
  const term = query.trim().toLowerCase();
  const heldSkill = (skillId: string) => byId.get(skillId) ?? held.find((skill) => skill.id === skillId);
  const editGroups = groupSkills(categories, (catalog.data?.skills ?? []).filter((skill) =>
    heldIds.has(skill.id) || (!skill.archived && (!term || skill.name.toLowerCase().includes(term)))));
  const setNote = (skillId: string, note: string) =>
    setDraft((rows) => (rows ?? []).map((row) => (row.skillId === skillId ? { ...row, note } : row)));
  return (
    <Section title={<T id="staff.skills.title">Skills</T>} action={action}>
      <input className="skill-find" type="search" aria-label="Find a skill" placeholder={findPlaceholder}
        data-copy-id="staff.skills.find.placeholder" value={query} onChange={(event) => setQuery(event.target.value)} />
      <ErrorText message={error || catalog.error} />
      <dl className="skill-groups is-editing">
        {editGroups.map(({ category, skills }) => (
          <div key={category.id} className="skill-group">
            <dt>{category.name}</dt>
            <dd className="skill-chips">
              {skills.map((skill) => heldIds.has(skill.id) ? (
                <SkillChip key={skill.id} skill={skill} onRemove={() => setDraft((rows) => (rows ?? []).filter((row) => row.skillId !== skill.id))} />
              ) : (
                <button key={skill.id} type="button" className="skill-chip is-add" aria-label={`Add ${skill.name}`}
                  onClick={() => setDraft((rows) => [...(rows ?? []), { skillId: skill.id, note: "" }])}>
                  + {skill.name}
                </button>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      {draft.length > 0 && (
        <div className="skill-notes">
          <small className="field-label"><T id="staff.skills.notes">Notes</T></small>
          {draft.map((row) => {
            const skill = heldSkill(row.skillId);
            return (
              <label key={row.skillId} className="skill-note-row">
                <span>{skill?.name ?? ""}</span>
                <input aria-label={`Note for ${skill?.name ?? "skill"}`} value={row.note} maxLength={SKILL_NOTE_MAX}
                  placeholder={notePlaceholder} data-copy-id="staff.skills.note.placeholder"
                  onChange={(event) => setNote(row.skillId, event.target.value)} />
              </label>
            );
          })}
        </div>
      )}
      <form className="skill-new" noValidate onSubmit={(event) => { event.preventDefault(); void addNew(); }}>
        <input aria-label="New skill" value={newName} maxLength={100} placeholder={newPlaceholder}
          data-copy-id="staff.skills.new.placeholder" onChange={(event) => setNewName(event.target.value)} />
        <Dropdown variant="field" aria-label="Category" value={newCategory}
          options={activeCategories.map((category) => ({ value: category.id, label: category.name }))}
          onValueChange={setNewCategory} />
        <Button type="submit" variant="outline" disabled={saving}><Plus size={14} aria-hidden="true" /><T id="staff.skills.add-new">Add skill</T></Button>
      </form>
    </Section>
  );
}

// "Bar (any)" style label for a whole category in a skill filter.
export function useAnyLabel(): (category: string) => string {
  const any = useCopy("staff.skills.category-any", "(any)");
  return (category: string) => `${category} ${any}`;
}
