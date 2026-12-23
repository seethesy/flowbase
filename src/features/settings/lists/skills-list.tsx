import { useState, type ReactNode } from "react";
import { Plus, Sparkles } from "lucide-react";
import { groupSkills, type Skill, type SkillCategory } from "../../../../shared/skills";
import { T, useCopy } from "../../../app/copy";
import { Button, EmptyState } from "../../../components/shared";
import { ReorderList } from "../../../components/shared/reorder-list";
import { Dropdown } from "../../../components/ui/Dropdown";
import { refreshSkills, skillsApi, useSkillCatalog } from "../../../services/skills";
import { SaveMessages, useSaveState } from "../tabs/common";
import { ArchiveButton, ArchivedRow, ArchivedSection, RenameButton, RenameForm } from "./list-rows";
import "./lists.css";

// Company settings › Lists › Skills: the skill list grouped by category.
// Admins add, rename, reorder and archive categories and skills, and move a
// skill to another category as they rename it. A category is archived once
// nothing active is left in it; archived skills stay on the people who have
// them, and one nobody has can be deleted for good.
export function SkillsList() {
  const catalog = useSkillCatalog();
  const save = useSaveState();
  const categoryPlaceholder = useCopy("settings.skills.new-category.placeholder", "New Category");
  const skillPlaceholder = useCopy("settings.skills.new-skill.placeholder", "New Skill");
  const [categoryName, setCategoryName] = useState("");
  const [skillName, setSkillName] = useState("");
  const [skillCategory, setSkillCategory] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  // The archived skills Delete All left because people still have them.
  const [kept, setKept] = useState<string[]>([]);
  const categories = catalog.data?.categories ?? [];
  const skills = catalog.data?.skills ?? [];
  const active = categories.filter((category) => !category.archived);
  const activeSkills = skills.filter((skill) => !skill.archived);
  const archivedSkills = skills.filter((skill) => skill.archived);
  const archivedCategories = categories.filter((category) => category.archived);
  const pickedCategory = skillCategory || active[0]?.id || "";
  const run = (work: () => Promise<unknown>, notice: string) => {
    setKept([]);
    return save.run(async () => { await work(); await refreshSkills(); }, notice);
  };
  // Every category, empty ones too, so a new category shows at once.
  const groups = [...active].sort((a, b) => a.sortOrder - b.sortOrder).map((category) => ({
    ...category,
    skills: groupSkills([category], activeSkills)[0]?.skills ?? [],
  }));
  const skillRow = (skill: Skill, handle: ReactNode) => (
    <div className="list-row">
      {renaming === skill.id ? (
        <SkillForm skill={skill} categories={active} busy={save.busy} onCancel={() => setRenaming(null)}
          onSave={(input) => void run(() => skillsApi.update(skill.id, input), "Skill saved.").then((ok) => ok && setRenaming(null))} />
      ) : (
        <>
          {handle}
          <span className="list-row__name">{skill.name}</span>
          <span className="list-row__actions">
            <span className="skills-settings-count">
              <T id="settings.skills.people" values={{ count: skill.people }}>{"{count} people"}</T>
            </span>
            <RenameButton name={skill.name} disabled={save.busy} onClick={() => setRenaming(skill.id)} />
            <ArchiveButton name={skill.name} disabled={save.busy}
              onClick={() => void run(() => skillsApi.setArchived(skill.id, true), `${skill.name} archived.`)} />
          </span>
        </>
      )}
    </div>
  );
  return (
    <div className="skills-settings" aria-label="Skills">
      <p className="settings-hint">
        <T id="settings.skills.hint">What people can do, in categories. Admins add skills to people on their staff page or, for many at once, in the staff directory. Archived skills stay on people who have them but can't be added to anyone else.</T>
      </p>
      <SaveMessages error={save.error || catalog.error || ""} notice={save.notice} />
      {kept.length > 0 && <p role="status"><T id="settings.skills.kept" values={{ names: kept.join(", ") }}>{"Kept because people still have them: {names}."}</T></p>}
      <ReorderList rows={groups} label="Skill Categories" className="skill-categories"
        onReorder={(ids) => run(() => skillsApi.orderCategories(ids), "Order saved.")}>
        {(category, handle) => (
          <section className="skill-category" aria-label={category.name}>
            <header className="list-row">
              {renaming === category.id ? (
                <RenameForm name={category.name} busy={save.busy} onCancel={() => setRenaming(null)}
                  onSave={(name) => void run(() => skillsApi.renameCategory(category.id, name.trim()), "Renamed.").then((ok) => ok && setRenaming(null))} />
              ) : (
                <>
                  {handle}
                  <h3 className="list-row__name">{category.name}</h3>
                  <span className="list-row__actions">
                    <RenameButton name={category.name} disabled={save.busy} onClick={() => setRenaming(category.id)} />
                    <ArchiveButton name={category.name} disabled={save.busy}
                      onClick={() => void run(() => skillsApi.setCategoryArchived(category.id, true), `${category.name} archived.`)} />
                  </span>
                </>
              )}
            </header>
            <ReorderList rows={category.skills} label={`${category.name} skills`} className="list-rows"
              onReorder={(ids) => run(() => skillsApi.order(category.id, ids), "Order saved.")}>
              {skillRow}
            </ReorderList>
            {!category.skills.length && <EmptyState compact icon={Sparkles} title={<T id="settings.skills.no-skills">No skills yet.</T>} />}
          </section>
        )}
      </ReorderList>
      <form className="settings-inline" noValidate onSubmit={(event) => {
        event.preventDefault();
        const name = skillName.trim();
        if (!name) return save.fail("Enter a skill.");
        if (!pickedCategory) return save.fail("Add a category first.");
        void run(() => skillsApi.add(name, pickedCategory), `${name} added.`).then((ok) => ok && setSkillName(""));
      }}>
        <input aria-label="New Skill" placeholder={skillPlaceholder} data-copy-id="settings.skills.new-skill.placeholder"
          value={skillName} maxLength={100} onChange={(event) => setSkillName(event.target.value)} />
        <Dropdown variant="field" aria-label="New skill's category" value={pickedCategory}
          options={active.map((each) => ({ value: each.id, label: each.name }))} onValueChange={setSkillCategory} />
        <Button type="submit" disabled={save.busy}><Plus size={14} aria-hidden="true" /><T id="settings.skills.add-skill">Add Skill</T></Button>
      </form>
      <form className="settings-inline" noValidate onSubmit={(event) => {
        event.preventDefault();
        const name = categoryName.trim();
        if (!name) return save.fail("Enter a category.");
        void run(() => skillsApi.addCategory(name), `${name} added.`).then((ok) => ok && setCategoryName(""));
      }}>
        <input aria-label="New Category" placeholder={categoryPlaceholder} data-copy-id="settings.skills.new-category.placeholder"
          value={categoryName} maxLength={100} onChange={(event) => setCategoryName(event.target.value)} />
        <Button type="submit" variant="outline" disabled={save.busy}><Plus size={14} aria-hidden="true" /><T id="settings.skills.add-category">Add Category</T></Button>
      </form>
      <ArchivedSection count={archivedSkills.length + archivedCategories.length} busy={save.busy}
        deleteAllBody={<T id="settings.skills.delete-all-body">Skills people still have are kept, with their category. This cannot be undone.</T>}
        onDeleteAll={() => {
          let left: string[] = [];
          void run(async () => { left = (await skillsApi.removeArchived()).kept; }, "Archived skills deleted.").then((ok) => ok && setKept(left));
        }}>
        {archivedCategories.map((category) => (
          <ArchivedRow key={category.id} name={category.name} busy={save.busy}
            note={<> <T id="settings.skills.category-tag">(category)</T></>}
            deleteBody={<T id="settings.skills.delete-category-body">Its archived skills must be deleted first. This cannot be undone.</T>}
            onRestore={() => void run(() => skillsApi.setCategoryArchived(category.id, false), `${category.name} restored.`)}
            onDelete={() => void run(() => skillsApi.removeCategory(category.id), `${category.name} deleted.`)} />
        ))}
        {archivedSkills.map((skill) => (
          <ArchivedRow key={skill.id} name={skill.name} busy={save.busy}
            deleteBody={<T id="settings.skills.delete-body">A skill people still have can't be deleted: take it off them first. This cannot be undone.</T>}
            onRestore={() => void run(() => skillsApi.setArchived(skill.id, false), `${skill.name} restored.`)}
            onDelete={() => void run(() => skillsApi.remove(skill.id), `${skill.name} deleted.`)} />
        ))}
      </ArchivedSection>
    </div>
  );
}

// Renames a skill in place, with the category it belongs to beside it.
function SkillForm({ skill, categories, busy, onSave, onCancel }: {
  skill: Skill;
  categories: SkillCategory[];
  busy: boolean;
  onSave: (input: { name: string; categoryId: string }) => void;
  onCancel: () => void;
}) {
  const [categoryId, setCategoryId] = useState(skill.categoryId);
  return (
    <RenameForm name={skill.name} busy={busy} onCancel={onCancel} onSave={(name) => onSave({ name: name.trim(), categoryId })}>
      <Dropdown variant="field" aria-label={`Category of ${skill.name}`} value={categoryId}
        options={categories.map((each) => ({ value: each.id, label: each.name }))} onValueChange={setCategoryId} />
    </RenameForm>
  );
}
