import { useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, Plus, Sparkles } from "lucide-react";
import { groupSkills, type Skill, type SkillCategory } from "../../../shared/skills";
import { T, useCopy } from "../../app/copy";
import { Button, EmptyState } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { refreshSkills, skillsApi, useSkillCatalog } from "../../services/skills";
import { SaveMessages, useSaveState } from "./tabs/common";
import "../staff/skills.css";

// Company settings › Lists › Skills: the skill list grouped by category.
// Admins add, rename, reorder and archive categories and skills, and move a
// skill to another category. A category is archived once nothing active is
// left in it; archived skills stay on the people who have them.
export function SkillsSettings() {
  const catalog = useSkillCatalog();
  const save = useSaveState();
  const categoryPlaceholder = useCopy("settings.skills.new-category.placeholder", "New category");
  const skillPlaceholder = useCopy("settings.skills.new-skill.placeholder", "New skill");
  const [categoryName, setCategoryName] = useState("");
  const [skillName, setSkillName] = useState("");
  const [skillCategory, setSkillCategory] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; kind: "category" | "skill"; name: string } | null>(null);
  const categories = catalog.data?.categories ?? [];
  const skills = catalog.data?.skills ?? [];
  const active = categories.filter((category) => !category.archived);
  const activeSkills = skills.filter((skill) => !skill.archived);
  const archivedSkills = skills.filter((skill) => skill.archived);
  const archivedCategories = categories.filter((category) => category.archived);
  const pickedCategory = skillCategory || active[0]?.id || "";
  const run = (work: () => Promise<unknown>, notice: string) =>
    save.run(async () => { await work(); await refreshSkills(); }, notice);
  const moveCategory = (category: SkillCategory, by: -1 | 1) => {
    const ids = active.map((each) => each.id);
    const from = ids.indexOf(category.id);
    const to = from + by;
    if (to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to], ids[from]];
    void run(() => skillsApi.orderCategories(ids), "Order saved.");
  };
  const moveSkill = (inCategory: Skill[], skill: Skill, by: -1 | 1) => {
    const ids = inCategory.map((each) => each.id);
    const from = ids.indexOf(skill.id);
    const to = from + by;
    if (to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to], ids[from]];
    void run(() => skillsApi.order(skill.categoryId, ids), "Order saved.");
  };
  const rename = (event: FormEvent) => {
    event.preventDefault();
    if (!renaming) return;
    const work = renaming.kind === "category"
      ? () => skillsApi.renameCategory(renaming.id, renaming.name.trim())
      : () => skillsApi.update(renaming.id, { name: renaming.name.trim() });
    void run(work, "Renamed.").then((ok) => ok && setRenaming(null));
  };
  const renameForm = (id: string, label: string) => renaming?.id === id ? (
    <form className="settings-inline" onSubmit={rename}>
      <input aria-label={`New name for ${label}`} value={renaming.name} maxLength={100} autoFocus
        onChange={(event) => setRenaming({ ...renaming, name: event.target.value })} />
      <Button shortcut="save" type="submit" disabled={save.busy}><T id="settings.skills.save">Save</T></Button>
      <Button type="button" variant="outline" onClick={() => setRenaming(null)}><T id="settings.skills.cancel">Cancel</T></Button>
    </form>
  ) : null;
  // Every category, empty ones too, so a new category shows at once.
  const groups = [...active].sort((a, b) => a.sortOrder - b.sortOrder).map((category) => ({
    category,
    skills: groupSkills([category], activeSkills)[0]?.skills ?? [],
  }));
  return (
    <div className="skills-settings" aria-label="Skills">
      <p className="settings-hint">
        <T id="settings.skills.hint">What people can do, in categories. Admins add skills to people on their staff page or, for many at once, in the staff directory. Archived skills stay on people who have them but can't be added to anyone else.</T>
      </p>
      <SaveMessages error={save.error || catalog.error || ""} notice={save.notice} />
      {groups.map(({ category, skills: inCategory }, index) => (
        <section key={category.id} className="skills-settings-category" aria-label={category.name}>
          <header>
            {renameForm(category.id, category.name) ?? <>
              <h3>{category.name}</h3>
              <span className="settings-actions">
                <Button variant="outline" size="icon" aria-label={`Move ${category.name} up`} disabled={save.busy || index === 0}
                  onClick={() => moveCategory(category, -1)}><ArrowUp size={14} /></Button>
                <Button variant="outline" size="icon" aria-label={`Move ${category.name} down`} disabled={save.busy || index === groups.length - 1}
                  onClick={() => moveCategory(category, 1)}><ArrowDown size={14} /></Button>
                <Button variant="outline" disabled={save.busy} aria-label={`Rename ${category.name}`}
                  onClick={() => setRenaming({ id: category.id, kind: "category", name: category.name })}><T id="settings.skills.rename">Rename</T></Button>
                <Button variant="outline" disabled={save.busy} aria-label={`Archive ${category.name}`}
                  onClick={() => void run(() => skillsApi.setCategoryArchived(category.id, true), `${category.name} archived.`)}>
                  <T id="settings.skills.archive">Archive</T>
                </Button>
              </span>
            </>}
          </header>
          <ul className="settings-list" aria-label={`${category.name} skills`}>
            {inCategory.map((skill, at) => (
              <li key={skill.id}>
                {renameForm(skill.id, skill.name) ?? <>
                  <span>{skill.name}</span>
                  <span className="settings-actions">
                    <span className="skills-settings-count">
                      <T id="settings.skills.people" values={{ count: skill.people }}>{"{count} people"}</T>
                    </span>
                    <Dropdown variant="field" aria-label={`Category of ${skill.name}`} value={skill.categoryId}
                      options={active.map((each) => ({ value: each.id, label: each.name }))}
                      onValueChange={(categoryId) => categoryId !== skill.categoryId &&
                        void run(() => skillsApi.update(skill.id, { categoryId }), `${skill.name} moved.`)} />
                    <Button variant="outline" size="icon" aria-label={`Move ${skill.name} up`} disabled={save.busy || at === 0}
                      onClick={() => moveSkill(inCategory, skill, -1)}><ArrowUp size={14} /></Button>
                    <Button variant="outline" size="icon" aria-label={`Move ${skill.name} down`} disabled={save.busy || at === inCategory.length - 1}
                      onClick={() => moveSkill(inCategory, skill, 1)}><ArrowDown size={14} /></Button>
                    <Button variant="outline" disabled={save.busy} aria-label={`Rename ${skill.name}`}
                      onClick={() => setRenaming({ id: skill.id, kind: "skill", name: skill.name })}><T id="settings.skills.rename">Rename</T></Button>
                    <Button variant="outline" disabled={save.busy} aria-label={`Archive ${skill.name}`}
                      onClick={() => void run(() => skillsApi.setArchived(skill.id, true), `${skill.name} archived.`)}>
                      <T id="settings.skills.archive">Archive</T>
                    </Button>
                  </span>
                </>}
              </li>
            ))}
          </ul>
          {!inCategory.length && <EmptyState compact icon={Sparkles} title={<T id="settings.skills.no-skills">No skills yet.</T>} />}
        </section>
      ))}
      <form className="settings-inline" noValidate onSubmit={(event) => {
        event.preventDefault();
        const name = skillName.trim();
        if (!name) return save.fail("Enter a skill.");
        if (!pickedCategory) return save.fail("Add a category first.");
        void run(() => skillsApi.add(name, pickedCategory), `${name} added.`).then((ok) => ok && setSkillName(""));
      }}>
        <input aria-label="New skill" placeholder={skillPlaceholder} data-copy-id="settings.skills.new-skill.placeholder"
          value={skillName} maxLength={100} onChange={(event) => setSkillName(event.target.value)} />
        <Dropdown variant="field" aria-label="New skill's category" value={pickedCategory}
          options={active.map((each) => ({ value: each.id, label: each.name }))} onValueChange={setSkillCategory} />
        <Button type="submit" disabled={save.busy}><Plus size={14} aria-hidden="true" /><T id="settings.skills.add-skill">Add skill</T></Button>
      </form>
      <form className="settings-inline" noValidate onSubmit={(event) => {
        event.preventDefault();
        const name = categoryName.trim();
        if (!name) return save.fail("Enter a category.");
        void run(() => skillsApi.addCategory(name), `${name} added.`).then((ok) => ok && setCategoryName(""));
      }}>
        <input aria-label="New category" placeholder={categoryPlaceholder} data-copy-id="settings.skills.new-category.placeholder"
          value={categoryName} maxLength={100} onChange={(event) => setCategoryName(event.target.value)} />
        <Button type="submit" variant="outline" disabled={save.busy}><Plus size={14} aria-hidden="true" /><T id="settings.skills.add-category">Add category</T></Button>
      </form>
      {(archivedSkills.length > 0 || archivedCategories.length > 0) && (
        <details className="settings-archived">
          <summary><T id="settings.skills.archived" values={{ archivedCount: archivedSkills.length + archivedCategories.length }}>{"Archived ({archivedCount})"}</T></summary>
          <ul className="settings-list">
            {archivedCategories.map((category) => (
              <li key={category.id}>
                <span><T id="settings.skills.archived-category" values={{ name: category.name }}>{"{name} (category)"}</T></span>
                <Button variant="outline" disabled={save.busy} aria-label={`Restore ${category.name}`}
                  onClick={() => void run(() => skillsApi.setCategoryArchived(category.id, false), `${category.name} restored.`)}>
                  <T id="settings.skills.restore">Restore</T>
                </Button>
              </li>
            ))}
            {archivedSkills.map((skill) => (
              <li key={skill.id}>
                <span>{skill.name}</span>
                <span className="skills-settings-count">
                  <T id="settings.skills.people" values={{ count: skill.people }}>{"{count} people"}</T>
                </span>
                <Button variant="outline" disabled={save.busy} aria-label={`Restore ${skill.name}`}
                  onClick={() => void run(() => skillsApi.setArchived(skill.id, false), `${skill.name} restored.`)}>
                  <T id="settings.skills.restore">Restore</T>
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

// A position's suggested skills, beside it on Company settings › Lists ›
// Staff positions. The staffing person picker opens filtered to them.
export function PositionSkillsPicker({ positionId, positionLabel }: { positionId: string; positionLabel: string }) {
  const catalog = useSkillCatalog();
  const save = useSaveState();
  const chosen = catalog.data?.positionSkills[positionLabel] ?? [];
  const options = groupSkills(catalog.data?.categories ?? [], (catalog.data?.skills ?? []).filter((skill) => !skill.archived))
    .flatMap(({ category, skills }) => skills.map((skill) => ({ value: skill.id, label: skill.name, group: category.name })));
  const none = useCopy("settings.skills.suggested-none", "Suggested skills");
  return (
    <span className="position-skills">
      <Dropdown multiple checkboxes searchable variant="field" aria-label={`Suggested skills for ${positionLabel}`}
        placeholder={none} value={chosen} options={options}
        summary={chosen.length ? <T id="settings.skills.suggested-count" values={{ count: chosen.length }}>{"{count} suggested skills"}</T> : none}
        onValueChange={(skillIds) => void save.run(async () => {
          await skillsApi.setPositionSkills(positionId, skillIds);
          await refreshSkills();
        }, "Suggested skills saved.")} />
      {save.error && <span role="alert" className="error-message">{save.error}</span>}
    </span>
  );
}
