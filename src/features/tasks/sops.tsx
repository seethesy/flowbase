import { TrailBackLink } from "../../app/navigation-trail";
import { formatBusinessDate, formatBusinessDateTime } from "../../../shared/time";
import { useState, type FormEvent } from "react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import type { ColumnDef } from "@tanstack/react-table";
import type { SopSummary } from "../../../shared/sops";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { JSONContent } from "@tiptap/core";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button, DataTable, FilterBar, FormField, LoadingSkeleton, PageHeader, SearchInput, Section, ErrorText } from "../../components/shared";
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
import { Pencil } from "lucide-react";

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
      sortingFn: (a, b) => a.original.updatedAt.localeCompare(b.original.updatedAt),
      meta: { csv: (row) => row.updatedAt } },
  ];
  if (sops.error) return <ErrorText message={sops.error} />;
  return <>
    <PageHeader pageKey="sops.library" title={<T id="sops.sop-library.sop-library">SOP library</T>} subtitle={<T id="sops.sop-library.standard-procedures-for-production-and">Standard procedures for production and kitchen work.</T>}>
      {can("sops.write") && <Button asChild><Link to="/sops/new"><T id="sops.sop-library.new-sop">New SOP</T></Link></Button>}
    </PageHeader>
    <PageGrid pageKey="sops.library">
    <Block id="procedures" name="Procedures" h={20}>
    <Section title={<T id="sops.sop-library.procedures">Procedures</T>}>
      {/* the pill filter bar, a Search pill and an Area pill (the
          table calls the category Area). */}
      <FilterBar state={filters} actionsOf="sops.library" views={false}>
        <SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="sops.sop-library.search-sops" />
        <SearchInput className="filter-search-pill" value={category} onChange={setCategory} placeholder={allCategoriesPlaceholder} copyId="sops.sop-library.all-categories.placeholder" />
      </FilterBar>
      {!sops.data ? <LoadingSkeleton /> :
        <DataTable search={false} copyKey="sops.library" exportName="sops" data={sops.data} columns={columns} refreshing={sops.refreshing}
          onRow={(row) => navigate(`/sops/${row.id}`)}
          empty={{ title: <T id="sops.sop-library.no-sops-found">No SOPs yet</T>, description: <T id="sops.sop-library.no-sops-description">Add the first with New SOP.</T> }}
          selection={{ rowId: (row) => row.id, ...deletable }} />}
    </Section>
    </Block>
    </PageGrid>
  </>;
}

export function SopDetail() {
  const { id = "" } = useParams();
  return <SopRecord key={id} id={id} />;
}

// A different SOP (including New) starts a fresh record editor, while the shared
// page layout continues to apply to all records.
function SopRecord({ id }: { id: string }) {
  const navigate = useNavigate();
  const { can } = usePermissions();
  const creating = id === "new";
  const sop = useResource(["sops", id], () => sopsApi.get(id), { enabled: !creating });
  const [editing, setEditing] = useState(creating);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("");
  const [content, setContent] = useState<JSONContent>(emptyRichText);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [shownVersion, setShownVersion] = useState<number | null>(null);
  if (creating && !can("sops.write")) return <ErrorText message="You cannot create SOPs." />;
  if (sop.error) return <ErrorText message={sop.error} />;
  if (!creating && !sop.data) return <LoadingSkeleton />;
  const data = sop.data;
  const beginEdit = () => {
    if (!data) return;
    setTitle(data.title); setCategory(data.category); setContent(data.content);
    setEditing(true);
  };
  const save = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const saved = data
        ? await sopsApi.update(id, { title, category, content, version: data.version })
        : await sopsApi.create({ title, category, content });
      if (data) sop.replace(saved);
      else navigate(`/sops/${saved.id}`, { replace: true });
      setEditing(false);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const selected = data?.history.find((version) => version.version === shownVersion);
  return <>
    <TrailBackLink to="/sops"><T id="sops.sop-detail.sop-library">← SOP library</T></TrailBackLink>
    <PageHeader pageKey="sops.detail" title={creating ? <T id="sops.sop-detail.new-sop">New SOP</T> : data?.title ?? <T id="sops.sop-detail.sop">SOP</T>} />
    <ErrorText message={error} />
    {/* Option A. Procedure's Edit edits in the card; the page keeps
        its glance, attachments and history while it does. */}
    <RecordPageLayout pageKey="sops.detail">
    <PageGrid pageKey="sops.detail"
      columns={{ above: ["at-a-glance"], columns: [["procedure"], ["attachments", "edit-history"]], weights: [2, 1] }}>
    {data && <Block id="at-a-glance" name="At a glance" h={4}>
      <AtAGlance source="sops" row={data as unknown as Record<string, unknown>} values={{
        owner: data.owner ?? "—",
        version: <T id="sops.glance.version" values={{ version: data.version }}>{"Version {version}"}</T>,
        updatedAt: formatBusinessDate(data.updatedAt),
      }} sublines={{
        owner: data.category,
        updatedAt: data.history[0]?.editorName ?? undefined,
      }} />
    </Block>}
    <Block id="procedure" name="Procedure" h={18}>
    {editing ? <Section title={<T id="sops.sop-detail.procedure">Procedure</T>}>
      <form className="card-edit-form" onSubmit={save}>
        <FormField label={<T id="sops.sop-detail.title">Title</T>}><input required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></FormField>
        <FormField label={<T id="sops.sop-detail.category">Category</T>}><input required maxLength={100} value={category} onChange={(e) => setCategory(e.target.value)} /></FormField>
        <RichTextEditor label="SOP content" value={content} onChange={setContent} />
        <div className="card-edit-actions">
          {data && <Button type="button" variant="ghost" onClick={() => setEditing(false)}><T id="sops.sop-detail.cancel">Cancel</T></Button>}
          <Button type="submit" disabled={busy}>{busy ? <T id="sops.sop-detail.saving">Saving…</T> : <T id="sops.sop-detail.save-sop">Save SOP</T>}</Button>
        </div>
      </form>
    </Section> : data && <Section title={<T id="sops.sop-detail.procedure">Procedure</T>}
      action={can("sops.write") && <Button variant="outline" onClick={beginEdit}><Pencil size={14} /><T id="sops.sop-detail.edit-sop">Edit</T></Button>}>
      <RichTextView doc={data.content} />
    </Section>}
    </Block>
    {data && <Block id="attachments" name="Attachments" h={8}><Attachments recordType="sop" recordId={id} /></Block>}
    {data && <Block id="edit-history" name="Edit history" h={12}>
      <Section title={<T id="sops.sop-detail.edit-history">Edit history</T>}>
        <ol>{data.history.map((version) => <li key={version.id}>
          <button type="button" onClick={() => setShownVersion(version.version)}>
            <T id="sops.sop-detail.version-2" values={{ version: version.version }}>{"Version {version} · "}</T>{version.editorName ?? <T id="sops.sop-detail.unknown-editor">Unknown editor</T>} · {formatBusinessDateTime(version.editedAt)}
          </button>
        </li>)}</ol>
        {selected && <div><h3><T id="sops.sop-detail.version-3" values={{ version: selected.version, title: selected.title }}>{"Version {version}: {title}"}</T></h3><p>{selected.category}</p><RichTextView doc={selected.content} /></div>}
      </Section>
    </Block>}
    </PageGrid>
    </RecordPageLayout>
  </>;
}
