import { useId, useState, type ReactNode } from "react";
import { ChevronRight, Sparkles } from "lucide-react";
import { groupSkills, type Skill, type SkillCategory } from "../../../../shared/skills";
import { joined, Plural, T, useCopy } from "../../../app/copy";
import { usePermissions } from "../../../app/permissions";
import { Button, EmptyState, LoadingSkeleton } from "../../../components/shared";
import { ReorderList } from "../../../components/shared/reorder-list";
import { Dropdown } from "../../../components/ui/Dropdown";
import { refreshSkills, skillsApi, useSkillCatalog } from "../../../services/skills";
import { SaveMessages, useSaveState } from "../tabs/common";
import { ArchiveButton, ArchivedRow, ArchivedSection, RenameButton, RenameForm } from "./list-rows";
import { readOpenCategories, writeOpenCategories } from "./open-categories";
import "./lists.css";

type Category = SkillCategory & { skills: Skill[] };
type Run = (work: () => Promise<unknown>, notice: string) => Promise<boolean>;

// Company settings › Setup › Lists › Skills: a row per category that opens on its
// skills, with a field to add one there. Admins add, rename, reorder and
// archive categories and skills, and move a skill to another category as they
// rename it. A category is archived once nothing active is left in it; archived
// skills stay on the people who have them, and one nobody has can be deleted
// for good. Which categories are open is remembered per person on the device.
export function SkillsList() {
  const catalog = useSkillCatalog();
  const save = useSaveState();
  const userId = usePermissions().actor?.userId ?? null;
  const categoryPlaceholder = useCopy("settings.skills.new-category.placeholder", "New Category");
  const [categoryName, setCategoryName] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  // The archived skills Delete All left because people still have them.
  const [kept, setKept] = useState<string[]>([]);
  const [chosen, setChosen] = useState(() => readOpenCategories(userId));
  if (!catalog.data)
    return catalog.error ? <SaveMessages error={catalog.error} notice="" /> : <LoadingSkeleton />;
  const { categories, skills } = catalog.data;
  const active = categories.filter((category) => !category.archived).sort((a, b) => a.sortOrder - b.sortOrder);
  const activeSkills = skills.filter((skill) => !skill.archived);
  const archivedSkills = skills.filter((skill) => skill.archived);
  const archivedCategories = categories.filter((category) => category.archived);
  // Every category, empty ones too, so a new category shows at once.
  const groups: Category[] = active.map((category) => ({
    ...category, skills: groupSkills([category], activeSkills)[0]?.skills ?? [],
  }));
  // The first two stand open until this person opens or closes one.
  const open = active.map((category) => category.id).filter((id, index) => (chosen ? chosen.includes(id) : index < 2));
  const allOpen = open.length === active.length;
  const setOpen = (ids: string[]) => {
    setChosen(ids);
    writeOpenCategories(userId, ids);
  };
  const run: Run = (work, notice) => {
    setKept([]);
    return save.run(async () => { await work(); await refreshSkills(); }, notice);
  };
  return (
    <div className="skills-list" aria-label="Skills">
      <p className="settings-hint">
        <T id="settings.skills.hint">What people can do, in categories. Admins add skills to people on their staff page or, for many at once, in the staff directory. Archived skills stay on people who have them but can't be added to anyone else.</T>
      </p>
      <SaveMessages error={save.error || catalog.error || ""} notice={save.notice} />
      {kept.length > 0 && <p role="status"><T id="settings.skills.kept" values={{ names: kept.join(", ") }}>{"Kept because people still have them: {names}."}</T></p>}
      <div className="skills-summary">
        <p>{joined([
          <Plural key="categories" id="settings.skills.total-categories" count={active.length} one="{count} category" other="{count} categories" />,
          <Plural key="skills" id="settings.skills.total-skills" count={activeSkills.length} one="{count} skill" other="{count} skills" />,
        ], ", ")}</p>
        {active.length > 0 && (
          <Button type="button" variant="ghost" onClick={() => setOpen(allOpen ? [] : active.map((category) => category.id))}>
            {allOpen ? <T id="settings.skills.collapse-all">Collapse All</T> : <T id="settings.skills.expand-all">Expand All</T>}
          </Button>
        )}
      </div>
      <ReorderList rows={groups} label="Skill Categories" className="skill-categories"
        onReorder={(ids) => {
          // The ones open now stay open wherever they go.
          setOpen(open);
          return run(() => skillsApi.orderCategories(ids), "Order saved.");
        }}>
        {(category, handle) => (
          <CategoryBox category={category} categories={active} handle={handle} run={run} busy={save.busy} fail={save.fail}
            open={open.includes(category.id)}
            onToggle={() => setOpen(open.includes(category.id) ? open.filter((id) => id !== category.id) : [...open, category.id])}
            renaming={renaming} setRenaming={setRenaming} />
        )}
      </ReorderList>
      <form className="settings-inline" noValidate onSubmit={(event) => {
        event.preventDefault();
        const name = categoryName.trim();
        if (!name) return save.fail("Enter a category.");
        // A new category opens, ready for its skills.
        void run(async () => { setOpen([...open, (await skillsApi.addCategory(name)).id]); }, `${name} added.`)
          .then((ok) => ok && setCategoryName(""));
      }}>
        <input aria-label="New Category" placeholder={categoryPlaceholder} data-copy-id="settings.skills.new-category.placeholder"
          value={categoryName} maxLength={100} onChange={(event) => setCategoryName(event.target.value)} />
        <Button type="submit" variant="outline" disabled={save.busy}><T id="settings.skills.add-category">Add Category</T></Button>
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

// One category: its row, and while open its skills and the field to add one.
function CategoryBox({ category, categories, handle, open, onToggle, renaming, setRenaming, run, busy, fail }: {
  category: Category;
  categories: SkillCategory[];
  handle: ReactNode;
  open: boolean;
  onToggle: () => void;
  // The category or skill being renamed, one at a time.
  renaming: string | null;
  setRenaming: (id: string | null) => void;
  run: Run;
  busy: boolean;
  fail: (error: string) => void;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const placeholder = useCopy("settings.skills.new-skill-in.placeholder", "New Skill in {category}", { category: category.name });
  const skillRow = (skill: Skill, skillHandle: ReactNode) => (
    <div className="list-row">
      {renaming === skill.id ? (
        <SkillForm skill={skill} categories={categories} busy={busy} onCancel={() => setRenaming(null)}
          onSave={(input) => void run(() => skillsApi.update(skill.id, input), "Skill saved.").then((ok) => ok && setRenaming(null))} />
      ) : (
        <>
          {skillHandle}
          <span className="list-row__name">{skill.name}</span>
          <span className="list-row__actions">
            <RenameButton name={skill.name} disabled={busy} onClick={() => setRenaming(skill.id)} />
            <ArchiveButton name={skill.name} disabled={busy}
              onClick={() => void run(() => skillsApi.setArchived(skill.id, true), `${skill.name} archived.`)} />
          </span>
        </>
      )}
    </div>
  );
  return (
    <section className="skill-category" aria-label={category.name}>
      <header className="list-row">
        {renaming === category.id ? (
          <RenameForm name={category.name} busy={busy} onCancel={() => setRenaming(null)}
            onSave={(next) => void run(() => skillsApi.renameCategory(category.id, next.trim()), "Renamed.").then((ok) => ok && setRenaming(null))} />
        ) : (
          <>
            {handle}
            <h3 className="list-row__name">
              <button type="button" className="list-toggle" aria-expanded={open} aria-controls={`${id}-skills`} onClick={onToggle}>
                <ChevronRight size={16} aria-hidden="true" />
                <span><strong>{category.name}</strong>{" · "}<Plural id="settings.skills.category-count" count={category.skills.length} one="{count} skill" other="{count} skills" /></span>
              </button>
            </h3>
            <span className="list-row__actions">
              <RenameButton name={category.name} disabled={busy} onClick={() => setRenaming(category.id)} />
              <ArchiveButton name={category.name} disabled={busy}
                onClick={() => void run(() => skillsApi.setCategoryArchived(category.id, true), `${category.name} archived.`)} />
            </span>
          </>
        )}
      </header>
      <div id={`${id}-skills`} hidden={!open}>
        {open && (
          <>
            <ReorderList rows={category.skills} label={`${category.name} Skills`} className="list-rows"
              onReorder={(ids) => run(() => skillsApi.order(category.id, ids), "Order saved.")}>
              {skillRow}
            </ReorderList>
            {!category.skills.length && <EmptyState compact icon={Sparkles} title={<T id="settings.skills.no-skills">No skills yet.</T>} />}
            <form className="settings-inline" noValidate onSubmit={(event) => {
              event.preventDefault();
              const added = name.trim();
              if (!added) return fail("Enter a skill.");
              void run(() => skillsApi.add(added, category.id), `${added} added.`).then((ok) => ok && setName(""));
            }}>
              <input aria-label={`New Skill in ${category.name}`} placeholder={placeholder} data-copy-id="settings.skills.new-skill-in.placeholder"
                value={name} maxLength={100} onChange={(event) => setName(event.target.value)} />
              <Button type="submit" variant="outline" disabled={busy} aria-label={`Add to ${category.name}`}><T id="settings.skills.add">Add</T></Button>
            </form>
          </>
        )}
      </div>
    </section>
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
