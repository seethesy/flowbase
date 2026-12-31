import { BookOpen } from "lucide-react";
import { TrailBackLink } from "../../app/navigation-trail";
import { formatBusinessDate, formatBusinessDateTime } from "../../../shared/time";
import { useState } from "react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import type { ColumnDef } from "../../components/shared/table-features";
import type { Sop, SopSummary } from "../../../shared/sops";
import { Link, useParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import type { JSONContent } from "@tiptap/core";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button, DataTable, FilterBar, FormField, ListLimit, LoadingSkeleton, PageHeader, SearchInput, Section, ErrorText } from "../../components/shared";
import { useFilterSet } from "../../components/filter-row";
import { RichTextEditor } from "../../components/rich-text/RichTextEditor";
import { RichTextView } from "../../components/rich-text/RichTextView";
import { emptyRichText } from "../../components/rich-text/extensions";
import { sopsApi } from "../../services/sops";
import { Attachments } from "../common/attachments";
import { T, useCopy } from "../../app/copy";
import { useDeletable } from "../../app/live-edit/deletable";
import { AtAGlance } from "../../app/live-edit/glance";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { FilterItem, LayoutItem } from "../../app/live-edit/layout-row";
import { RecordHeaderActions } from "../../components/shared/record-header";
import {
  EditingMark, firstProblem, focusField, PageEditActions, RecordTitleInput, usePageEdit,
  type EditCheck, type EditProblem, type PageEdit,
} from "../../components/shared/page-edit";
import "./sops.css";

export function SopLibrary() {
  const allCategoriesPlaceholder = useCopy("sops.sop-library.all-categories.placeholder", "Area");
  const searchPlaceholder = useCopy("sops.sop-library.search-sops", "Search SOPs");
  const { can } = usePermissions();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const filters = useFilterSet({ search: [search, setSearch, ""], category: [category, setCategory, ""] });
  // A search or category change keeps the rows on screen, dimmed.
  const sops = useResource(["sops", search, category], () => sopsApi.list(search, category), { keepPrevious: true });
  const deletable = useDeletable("sop", () => sops.reload());
  const edit = async (row: SopSummary, change: { title?: string; category?: string }) => {
    const current = await sopsApi.get(row.id);
    await sopsApi.update(row.id, { title: change.title ?? current.title,
      category: change.category ?? current.category, content: current.content, version: current.version });
    sops.reload();
  };
  // Staffing › SOPs: Open, Title, Area, Owner, Updated, with inline
  // edits and delete. The Area is the SOP's category.
  const columns: ColumnDef<SopSummary, unknown>[] = [
    { accessorKey: "title", header: "Title", meta: { edit: "text", canEdit: () => can("sops.write"),
      onEdit: (row, value) => edit(row, { title: value }) } },
    { accessorKey: "category", header: "Area", meta: { edit: "text", canEdit: () => can("sops.write"),
      onEdit: (row, value) => edit(row, { category: value }) } },
    { id: "owner", header: "Owner", accessorFn: (row) => row.owner ?? "—" },
    { id: "updated", header: "Updated", accessorFn: (row) => formatBusinessDate(row.updatedAt),
      sortFn: (a, b) => a.original.updatedAt.localeCompare(b.original.updatedAt),
      meta: { csv: (row) => row.updatedAt } },
  ];
  if (sops.error) return <ErrorText message={sops.error} />;
  return <>
    <PageHeader pageKey="sops.library" title={<T id="sops.sop-library.sop-library">SOP Library</T>} subtitle={<T id="sops.sop-library.standard-procedures-for-production-and">Standard procedures for production and kitchen work.</T>}>
      {can("sops.write") && <Button asChild><Link to="/sops/new"><T id="sops.sop-library.new-sop">New SOP</T></Link></Button>}
    </PageHeader>
    <PageGrid pageKey="sops.library">
    <Block id="procedures" name="Procedures" h={20}>
    <Section title={<T id="sops.sop-library.procedures">Procedures</T>}>
      {/* the pill filter bar, a Search pill and an Area pill (the
          table calls the category Area). */}
      <FilterBar state={filters} actionsOf="sops.library" views={false}>
        <FilterItem id="sops.sop-library.search-sops" name="Search Box" keys={["search"]}>
          <SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="sops.sop-library.search-sops" />
        </FilterItem>
        <FilterItem id="sops.sop-library.all-categories.placeholder" name="Category" keys={["category"]}>
          <SearchInput className="filter-search-pill" value={category} onChange={setCategory} placeholder={allCategoriesPlaceholder} copyId="sops.sop-library.all-categories.placeholder" />
        </FilterItem>
      </FilterBar>
      <DataTable loading={!sops.data} search={false} copyKey="sops.library" exportName="sops" data={sops.data?.rows ?? []} columns={columns} refreshing={sops.refreshing}
          onRow={(row) => navigate(`/sops/${row.id}`)}
          empty={{
            title: <T id="sops.sop-library.no-sops-found">No SOPs yet.</T>,
            icon: BookOpen,
            action: { label: <T id="sops.sop-library.new-sop">New SOP</T>, to: "/sops/new", allowed: "sops.write" },
          }}
          selection={{ rowId: (row) => row.id, ...deletable }} />
      <ListLimit more={sops.data?.more}><T id="sops.sop-library.limit">Only the first 200 SOPs are listed, by area and title. Search finds the others.</T></ListLimit>
    </Section>
    </Block>
    </PageGrid>
  </>;
}

export function SopDetail() {
  const { id = "" } = useParams();
  return <SopRecord key={id} id={id} />;
}

type SopDraft = { title: string; category: string; content: JSONContent };
const sopDraftOf = (sop: Sop): SopDraft => ({ title: sop.title, category: sop.category, content: sop.content });
// What Save changes checks, in reading order: the title (the page title), then
// Procedure's category.
const sopChecks: EditCheck<SopDraft>[] = [
  (draft) => !draft.title.trim() && { field: "title", message: "Title is required." },
  (draft) => !draft.category.trim() && { field: "category", message: "Procedure › Category: enter a category." },
];

// A different SOP (including New) starts a fresh record page, while the shared
// page layout continues to apply to all records.
function SopRecord({ id }: { id: string }) {
  return id === "new" ? <NewSop /> : <SopPage id={id} />;
}

// One Edit for the page (as on the client page): the title in the header,
// the category and the procedure with its toolbar in Procedure; Save changes
// saves a new version, listed in Edit history.
function SopPage({ id }: { id: string }) {
  const { can } = usePermissions();
  const sop = useResource(["sops", id], () => sopsApi.get(id));
  const [shownVersion, setShownVersion] = useState<number | null>(null);
  const edit = usePageEdit({
    record: sop.data,
    canEdit: can("sops.write"),
    draftOf: sopDraftOf,
    checks: sopChecks,
    save: (record, draft) => sopsApi.update(record.id, { ...draft, version: record.version }),
    load: sopsApi.get,
    onSaved: sop.replace,
    what: "SOP",
  });
  if (sop.error) return <ErrorText message={sop.error} />;
  const data = sop.data;
  if (!data) return <LoadingSkeleton />;
  const { draft } = edit;
  const selected = data.history.find((version) => version.version === shownVersion);
  return <>
    <TrailBackLink to="/sops"><T id="sops.sop-detail.sop-library">← SOP Library</T></TrailBackLink>
    <PageHeader pageKey="sops.detail" eyebrowAside={<EditingMark edit={edit} />}
      title={draft ? <SopTitleInput draft={draft} edit={edit} /> : data.title}>
      {/* The record header rule: Edit, or Cancel and Save changes while editing. */}
      <RecordHeaderActions edit={edit.canEdit && <LayoutItem id="sops.detail.edit" name="Edit"><PageEditActions edit={edit} /></LayoutItem>} />
    </PageHeader>
    <ErrorText message={edit.error} />
    <RecordPageLayout pageKey="sops.detail">
    <PageGrid pageKey="sops.detail"
      columns={{ above: ["at-a-glance"], columns: [["procedure"], ["attachments", "edit-history"]], weights: [2, 1] }}>
    <Block id="at-a-glance" name="At a Glance" h={4}>
      <AtAGlance source="sops" row={data as unknown as Record<string, unknown>} values={{
        owner: data.owner ?? "—",
        version: <T id="sops.glance.version" values={{ version: data.version }}>{"Version {version}"}</T>,
        updatedAt: formatBusinessDate(data.updatedAt),
      }} sublines={{
        owner: data.category,
        updatedAt: data.history[0]?.editorName ?? undefined,
      }} />
    </Block>
    <Block id="procedure" name="Procedure" h={18}>
    <Section title={<T id="sops.sop-detail.procedure">Procedure</T>}>
      {draft ? <SopFields draft={draft} edit={edit} /> : <RichTextView doc={data.content} />}
    </Section>
    </Block>
    <Block id="attachments" name="Attachments" h={8}><Attachments recordType="sop" recordId={id} /></Block>
    <Block id="edit-history" name="Edit History" h={12}>
      <Section title={<T id="sops.sop-detail.edit-history">Edit History</T>}>
        <ol>{data.history.map((version) => <li key={version.id}>
          <button type="button" className="sop-version" onClick={() => setShownVersion(version.version)}>
            <T id="sops.sop-detail.version-2" values={{ version: version.version }}>{"Version {version} · "}</T>{version.editorName ?? <T id="sops.sop-detail.unknown-editor">Unknown editor</T>} · {formatBusinessDateTime(version.editedAt)}
          </button>
        </li>)}</ol>
        {selected && <div><h3><T id="sops.sop-detail.version-3" values={{ version: selected.version, title: selected.title }}>{"Version {version}: {title}"}</T></h3><p>{selected.category}</p><RichTextView doc={selected.content} /></div>}
      </Section>
    </Block>
    </PageGrid>
    </RecordPageLayout>
  </>;
}

// New SOP: the same page, already editing, with nothing to discard: Cancel
// goes back to the library and Save changes creates the SOP and opens it.
function NewSop() {
  const navigate = useNavigate();
  const { can } = usePermissions();
  const [draft, setDraft] = useState<SopDraft>({ title: "", category: "", content: emptyRichText });
  const [problem, setProblem] = useState<EditProblem | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  if (!can("sops.write")) return <ErrorText message="You cannot create SOPs." />;
  const submit = async () => {
    const found = firstProblem(draft, sopChecks);
    setProblem(found);
    if (found) {
      setError(found.message);
      focusField(found.field);
      return false;
    }
    setSaving(true); setError("");
    try {
      const saved = await sopsApi.create(draft);
      navigate(`/sops/${saved.id}`, { replace: true });
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally { setSaving(false); }
  };
  const edit = {
    editing: true, dirty: false, saving,
    start: () => undefined,
    cancel: async () => { navigate("/sops"); return true; },
    submit,
    set: <K extends keyof SopDraft>(key: K, value: SopDraft[K]) => setDraft((current) => ({ ...current, [key]: value })),
    field: (key: string, required = false) => ({
      "data-edit-field": key,
      ...(problem?.field === key && { "aria-invalid": true }),
      ...(required && { "aria-required": true }),
    }),
  };
  return <>
    <TrailBackLink to="/sops"><T id="sops.sop-detail.sop-library">← SOP Library</T></TrailBackLink>
    <PageHeader pageKey="sops.detail" recordName={<T id="sops.sop-detail.new-sop">New SOP</T>}
      title={<SopTitleInput draft={draft} edit={edit} />}>
      <RecordHeaderActions edit={<LayoutItem id="sops.detail.edit" name="Edit"><PageEditActions edit={edit} /></LayoutItem>} />
    </PageHeader>
    <ErrorText message={error} />
    <RecordPageLayout pageKey="sops.detail">
    <PageGrid pageKey="sops.detail"
      columns={{ above: ["at-a-glance"], columns: [["procedure"], ["attachments", "edit-history"]], weights: [2, 1] }}>
    <Block id="procedure" name="Procedure" h={18}>
    <Section title={<T id="sops.sop-detail.procedure">Procedure</T>}>
      <SopFields draft={draft} edit={edit} />
    </Section>
    </Block>
    </PageGrid>
    </RecordPageLayout>
  </>;
}

type SopEdit = Pick<PageEdit<SopDraft>, "set" | "field">;
function SopTitleInput({ draft, edit }: { draft: SopDraft; edit: SopEdit }) {
  return <RecordTitleInput label="SOP Title" value={draft.title} onChange={(title) => edit.set("title", title)} {...edit.field("title", true)} />;
}
// Procedure in Edit: the category and the procedure with its toolbar.
function SopFields({ draft, edit }: { draft: SopDraft; edit: SopEdit }) {
  return (
    <div className="card-edit-form">
      <FormField label={<T id="sops.sop-detail.category">Category</T>}>
        <input maxLength={100} value={draft.category} onChange={(e) => edit.set("category", e.target.value)} {...edit.field("category", true)} />
      </FormField>
      <RichTextEditor label="SOP Content" value={draft.content} onChange={(content) => edit.set("content", content)} />
    </div>
  );
}
