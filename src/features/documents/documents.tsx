import { FilterItem } from "../../app/live-edit/layout-row";
import { InvoiceStatus } from "../sales/invoices/invoice-status";
import { MultiFilter, useFilterSet } from "../../components/filter-row";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import type { ColumnDef } from "../../components/shared/table-features";
import { Upload } from "lucide-react";
import { Dropdown } from "../../components/ui/Dropdown";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { Button, DataTable, DetailDrawer, FilterBar, PageHeader, RecordBubble, SearchInput, UploadDropZone, type DeleteResult, ErrorText } from "../../components/shared";
import { useResource } from "../../app/useResource";
import { LoadMore, useWholeList } from "../../app/paging";
import { usePermissions } from "../../app/permissions";
import { T, useCopy } from "../../app/copy";
import { documentsApi, uploadDocument } from "../../services/documents";
import { proposalsApi, uploadProposalVersion } from "../../services/proposals";
import { EventPicker } from "../events/event-picker";
import type { FlowEvent } from "../../../shared/core-records";
import { isAdminRole } from "../../../shared/access";
import { documentPath } from "../../../shared/documents";
import { rowLinkTip } from "../../components/shared/row-link";
import { useBackState } from "../../app/back-state";
import { STORAGE_UNREACHABLE, StorageUnreachableError } from "../../services/attachments";
import { searchApi } from "../../services/search";
import { sopsApi } from "../../services/sops";
import { documentTypeCounts, documentTypeLabels, documentTypes, type DocumentRow, type DocumentType } from "../../../shared/documents";
import { sizeText, type AttachmentRecordType } from "../../../shared/attachments";
import "./documents.css";
import { companySettingsLink } from "../../../shared/settings-tabs";
import { formatBusinessDate } from "../../../shared/time";

const linkTypes: { value: AttachmentRecordType; label: string }[] = [
  { value: "document", label: "Unlinked" }, { value: "lead", label: "Leads" },
  { value: "client", label: "Clients" }, { value: "event", label: "Events" },
  { value: "venue", label: "Venues" }, { value: "vendor", label: "Vendors" },
  { value: "inventory_item", label: "Inventory" }, { value: "recipe", label: "Recipes" },
  { value: "sop", label: "SOPs" },
];
const extension = (name: string) => name.split(".").at(-1)?.toUpperCase() ?? "FILE";
// How many documents one answer holds; the list asks until it has them all.
const PORTION = 500;

function RecordPicker({ value, onChange }: {
  value: { type: AttachmentRecordType; id: string; name: string };
  onChange: (value: { type: AttachmentRecordType; id: string; name: string }) => void;
}) {
  const searchPlaceholder = useCopy("documents.picker.search.placeholder", "Search records…");
  const [term, setTerm] = useState("");
  const search = useResource(["document-link-search", term], () => searchApi.search(term), { enabled: term.trim().length >= 2 });
  const sops = useResource(["document-sop-search", term], () => sopsApi.list(term), { enabled: term.trim().length >= 2 });
  const options = [
    ...(search.data ?? []).map((row) => ({ type: row.type === "item" ? "inventory_item" as const : row.type as AttachmentRecordType, id: row.id, name: row.title })),
    ...(sops.data?.rows ?? []).map((row) => ({ type: "sop" as const, id: row.id, name: row.title })),
  ];
  return <div className="document-picker">
    <label><T id="documents.picker.link-to">Link to</T>
      <Dropdown value={value.type} onValueChange={(type) => onChange({ type: type as AttachmentRecordType, id: "", name: "" })}>
        {linkTypes.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
      </Dropdown>
    </label>
    {value.type !== "document" && <>
      <input aria-label="Find a Record" placeholder={searchPlaceholder} data-copy-id="documents.picker.search.placeholder"
        value={term} onChange={(event) => setTerm(event.target.value)} />
      {value.id && <p><T id="documents.picker.selected" values={{ name: value.name }}>{"Linked to {name}"}</T></p>}
      {term.trim().length >= 2 && <ul className="document-picker-results">
        {options.filter((row) => row.type === value.type).map((row) =>
          <li key={`${row.type}:${row.id}`}><button type="button" onClick={() => { onChange(row); setTerm(""); }}>{row.name}</button></li>)}
      </ul>}
    </>}
  </div>;
}

function LinkedCell({ row, writable, save }: { row: DocumentRow; writable: boolean;
  save: (change: { recordType: AttachmentRecordType; recordId: string }) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [link, setLink] = useState<{ type: AttachmentRecordType; id: string; name: string }>(
    { type: row.recordType, id: row.recordType === "document" ? "" : row.recordId, name: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const commit = async () => {
    if (link.type !== "document" && !link.id) return setError("Pick a linked record.");
    setBusy(true); setError("");
    try { await save({ recordType: link.type, recordId: link.type === "document" ? row.id : link.id }); setEditing(false); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  return <div className="document-linked-cell">
    <button type="button" disabled={!writable} className="table-edit-trigger" onClick={() => setEditing(true)}>
      {row.recordType === "document" ? <T id="documents.library.unlinked">Unlinked</T>
        : `${row.recordType} · ${row.recordId.slice(0, 8)}`}
    </button>
    {editing && <div className="document-linked-editor">
      <RecordPicker value={link} onChange={setLink} />
      <ErrorText message={error} />
      <Button shortcut="save" disabled={busy} onClick={() => void commit()}><T id="documents.library.save-link">Save Link</T></Button>
      <Button variant="outline" shortcut="cancel-editing" data-drops="" onClick={() => setEditing(false)}><T id="documents.library.cancel-link">Cancel</T></Button>
    </div>}
  </div>;
}

// Documents › Templates: the library limited to Template documents.
// Uploading from it makes a Template.
export function TemplatesPage() {
  return <DocumentsPage onlyType="template" />;
}

// The Documents library. With `onlyType` it lists that type only and
// leaves out the type buttons (Documents › Templates).
export function DocumentsPage({ onlyType }: { onlyType?: DocumentType } = {}) {
  const searchPlaceholder = useCopy("documents.library.search.placeholder", "Search files…");
  const { actor, can } = usePermissions();
  const files = useWholeList(["documents", "library"], (cursor) => documentsApi.list({ limit: PORTION }, cursor));
  // Back from a document returns to the list as it was.
  const back = onlyType ? "templates" : "documents";
  const [pickedType, setType] = useBackState<DocumentType | "">(`${back}.type`, "");
  const type = onlyType ?? pickedType;
  const [search, setSearch] = useBackState(`${back}.search`, "");
  const [linked, setLinked] = useBackState<string[]>(`${back}.linked`, []);
  const [uploader, setUploader] = useBackState<string[]>(`${back}.uploader`, []);
  const [updated, setUpdated] = useBackState(`${back}.updated`, "");
  const filters = useFilterSet({
    ...(onlyType ? {} : { type: [pickedType, setType, ""] as const }),
    search: [search, setSearch, ""], linked: [linked, setLinked, []], uploader: [uploader, setUploader, []], updated: [updated, setUpdated, ""],
  });
  // An older /documents?document=<id> link opens that document's page (its
  // preview panel is gone).
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const linkedId = params.get("document") ?? "";
  const [uploadOpen, setUploadOpen] = useState(false);
  // A delete from the document page comes back here with its Undo.
  const [undoId, setUndoId] = useState(() => params.get("deleted") ?? "");
  const all = files.data ?? [];
  const canProposals = can("proposals.read");
  const canBeos = can("beos.read");
  const made = useResource(["documents", "made", canProposals, canBeos], documentsApi.made, { enabled: !onlyType });
  const counts = documentTypeCounts(all, made.data ?? { proposals: null, beos: null });
  // The numbers count every file, so they wait for the last ones.
  const counted = (count: number) => (files.hasMore ? "…" : count);
  const madeProposals = made.data?.proposals ?? 0;
  const madeBeos = made.data?.beos ?? 0;
  const data = all.filter((row) =>
    (!type || row.docType === type) &&
    (!search || `${row.name} ${row.file.fileName}`.toLowerCase().includes(search.toLowerCase())) &&
    (!linked.length || linked.includes(row.recordType)) &&
    (!uploader.length || uploader.includes(row.file.uploadedBy ?? "")) &&
    (!updated || Date.parse(row.updatedAt) >= Date.now() - Number(updated) * 86_400_000));
  const linkedDocument = useResource(["documents", "linked", linkedId], () => documentsApi.get(linkedId), { enabled: Boolean(linkedId) }).data;
  useEffect(() => {
    if (linkedDocument) navigate(documentPath(linkedDocument), { replace: true });
  }, [linkedDocument, navigate]);
  const reload = () => files.reload();
  const edit = async (id: string, change: Parameters<typeof documentsApi.update>[1]) => {
    await documentsApi.update(id, change);
    reload();
  };
  const remove = async (ids: string[]): Promise<DeleteResult> => {
    const deleted: string[] = [];
    const skipped: DeleteResult["skipped"] = [];
    for (const id of ids) {
      const row = all.find((candidate) => candidate.id === id);
      if (!row) continue;
      if (row.protected) { skipped.push({ id, name: row.name, reason: "kept permanently" }); continue; }
      try { await documentsApi.archive(id); deleted.push(id); }
      catch (cause) { skipped.push({ id, name: row.name, reason: cause instanceof Error ? cause.message : String(cause) }); }
    }
    reload();
    return { deleted, skipped };
  };
  const columns: ColumnDef<DocumentRow, unknown>[] = [
    { accessorKey: "name", header: "Name", cell: ({ row }) => <RecordBubble kind="document" id={row.original.id} to={documentPath(row.original)}>{row.original.name}</RecordBubble>, meta: { edit: "text", canEdit: (row) => can("attachments.write") && row.group !== "invoice", onEdit: (row, value) => edit(row.id, { name: value }) } },
    { accessorKey: "docType", header: "Type", meta: { edit: "select", canEdit: (row) => can("attachments.write") && row.group !== "invoice" && (!row.protected || isAdminRole(actor?.role)),
      editOptions: documentTypes.map((entry) => ({ value: entry, label: documentTypeLabels[entry] })),
      onEdit: (row, value) => edit(row.id, { docType: value as DocumentType }) },
      cell: ({ row }) => <span className={`badge document-type-${row.original.docType}`}>{documentTypeLabels[row.original.docType]}{row.original.invoiceStatus && <> <InvoiceStatus status={row.original.invoiceStatus} /></>}</span> },
    { id: "file", header: "File", accessorFn: (row) => extension(row.file.fileName),
      cell: ({ row }) => <span className="badge">{extension(row.original.file.fileName)}</span> },
    { id: "linked", header: "Linked to", accessorFn: (row) => `${row.recordType}:${row.recordId}`,
      meta: { edit: "select" },
      cell: ({ row }) => <LinkedCell row={row.original} writable={can("attachments.write") && row.original.group !== "invoice"}
        save={(change) => edit(row.original.id, change)} /> },
    { id: "uploaded", header: "Uploaded By", accessorFn: (row) => row.file.uploaderName ?? "—" },
    { accessorKey: "updatedAt", header: "Updated", cell: ({ row }) => formatBusinessDate(row.original.updatedAt) },
    { id: "size", header: "Size", accessorFn: (row) => row.file.size, cell: ({ row }) => sizeText(row.original.file.size) },
  ];
  const upload = can("attachments.write") && <Button onClick={() => setUploadOpen(true)}><Upload size={16} /><T id="documents.library.upload">Upload</T></Button>;
  const uploaders = [...new Map(all.filter((row) => row.file.uploadedBy)
    .map((row) => [row.file.uploadedBy!, { value: row.file.uploadedBy!, label: row.file.uploaderName ?? "Unknown" }])).values()];
  const filterRow = <FilterBar table="documents.library" state={filters}>
      <FilterItem id="search" name="Search">
        <SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="documents.library.search.placeholder" />
      </FilterItem>
      <FilterItem id="linked" name="Linked to">
        <MultiFilter label="Linked to" options={linkTypes} value={linked} onChange={setLinked} />
      </FilterItem>
      <FilterItem id="uploader" name="Uploaded By">
        <MultiFilter label="Uploaded By" options={uploaders} value={uploader} onChange={setUploader} />
      </FilterItem>
      <FilterItem id="updated" name="Updated">
        <Dropdown aria-label="Updated" value={updated} onValueChange={setUpdated}>
          <option value="">Any Time</option><option value="7">Last 7 Days</option><option value="90">Last 90 Days</option>
        </Dropdown>
      </FilterItem>
    </FilterBar>;
  const table = <>
    <ErrorText message={files.error} />
    <DataTable loading={!files.data} paging={{ ...files, listKey: JSON.stringify([files.listKey, type, search, linked, uploader, updated]) }} search={false} tableKey="documents.library" exportName={onlyType ? "templates" : "documents"} data={data} columns={columns} rowHref={documentPath} tip={rowLinkTip}
      selection={{ rowId: (row) => row.id, onDelete: can("attachments.write") ? remove : undefined,
        onRestore: can("attachments.write") ? async (ids) => { await Promise.all(ids.map((id) => documentsApi.restore(id))); reload(); } : undefined }} />
    {files.failed && <LoadMore list={files} />}
  </>;
  return <>
    {onlyType ? <>
      <PageHeader pageKey="documents.templates" title={<T id="documents.templates.title">Document Templates</T>}
        subtitle={<T id="documents.templates.subtitle">Proposal, BEO and other blank forms to start from.</T>}>
        {/* the template builder for proposals and BEOs made in Flowbase. */}
        {can("settings.manage") && <Link className="btn btn-outline" to={companySettingsLink("templates")}><T id="documents.templates.settings-link">Template Builder in Company Settings</T></Link>}
        {upload}
      </PageHeader>
      <PageGrid pageKey="documents.templates">
        <Block id="documents-table" name="Templates" h={20}>{filterRow}{table}</Block>
      </PageGrid>
    </> : <>
      <PageHeader pageKey="documents.library" title={<T id="documents.library.title">Documents</T>}
        subtitle={<T id="documents.library.subtitle">Files linked to the work they belong to.</T>}>
        {upload}
      </PageHeader>
      <PageGrid pageKey="documents.library">
        {/* the type tabs and filters sit inside the Documents table. */}
        <Block id="documents-table" name="Documents" h={20}>
          <div className="document-type-tabs">
            <Button variant={type === "" ? "default" : "outline"} onClick={() => setType("")}><T id="documents.library.all">All</T> {counted(documentTypes.reduce((sum, entry) => sum + counts[entry], 0))}</Button>
            {documentTypes.map((entry) => <Button key={entry} variant={type === entry ? "default" : "outline"} onClick={() => setType(entry)}>
              {documentTypeLabels[entry]} {counted(counts[entry])}
            </Button>)}
          </div>
          {/* proposals and BEOs made in Flowbase have their own lists. */}
          {(madeProposals > 0 && (type === "" || type === "proposal") || madeBeos > 0 && (type === "" || type === "beo")) && <p className="document-made-note">
            <T id="documents.library.made-note">{"Proposals and BEOs made in {crmName} are counted here and open from their own lists:"}</T>
            {madeProposals > 0 && (type === "" || type === "proposal") && <Link className="tap-target" to="/proposals"><T id="documents.library.made-proposals" values={{ count: madeProposals }}>{"Proposals ({count})"}</T></Link>}
            {madeBeos > 0 && (type === "" || type === "beo") && <Link className="tap-target" to="/beos"><T id="documents.library.made-beos" values={{ count: madeBeos }}>{"BEOs ({count})"}</T></Link>}
          </p>}
          {filterRow}{table}
        </Block>
      </PageGrid>
    </>}
    {undoId && <div role="status" className="table-undo-toast"><T id="documents.library.deleted">Document deleted.</T>
      <Button variant="outline" onClick={() => void documentsApi.restore(undoId).then(() => { setUndoId(""); reload(); })}><T id="documents.library.undo">Undo</T></Button>
    </div>}
    {uploadOpen && <DocumentUpload onClose={() => setUploadOpen(false)} onSaved={reload} presetType={onlyType} />}
  </>;
}

// A storage upload that never reached storage shows the editable message.
const uploadError = (cause: unknown, unreachable: string) =>
  cause instanceof StorageUnreachableError ? unreachable : cause instanceof Error ? cause.message : String(cause);

// Also the Kitchen screen's "+ Upload menu", with the type preset.
export function DocumentUpload({ onClose, onSaved, presetType = "other" }: { onClose: () => void; onSaved: () => void; presetType?: DocumentType }) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [type, setType] = useState<DocumentType>(presetType);
  const [link, setLink] = useState<{ type: AttachmentRecordType; id: string; name: string }>({ type: "document", id: "", name: "" });
  // A Proposal goes on an event as a real proposal.
  const [event, setEvent] = useState<FlowEvent | null>(null);
  const [proposalId, setProposalId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const unreachable = useCopy("documents.upload.storage-unreachable", STORAGE_UNREACHABLE);
  const proposal = type === "proposal";
  const save = async () => {
    if (!file) return setError("Choose a file.");
    if (proposal && !event) return setError("Choose the proposal's event.");
    if (!proposal && link.type !== "document" && !link.id) return setError("Pick a linked record.");
    setBusy(true); setError("");
    try {
      if (proposal && event) {
        // A retry after a failed upload uploads to the proposal already made.
        let id = proposalId;
        if (!id) {
          id = (await proposalsApi.create({ eventId: event.id, title: name.trim().replace(/\.(docx|pdf)$/i, "") || event.title })).id;
          setProposalId(id);
        }
        await uploadProposalVersion(id, [file]);
      } else await uploadDocument(file, { name: name.trim() || file.name, docType: type, recordType: link.type,
        recordId: link.id || undefined });
      onSaved(); onClose();
    } catch (cause) { setError(uploadError(cause, unreachable)); }
    finally { setBusy(false); }
  };
  // The shared footer; the shared drop zone.
  return <DetailDrawer card="md" open onClose={onClose} title={<T id="documents.upload.title">Upload Document</T>}
    description={<T id="documents.upload.description">PDF, Word, Excel, JPG, PNG or HEIC. Maximum 25 MB.</T>}
    footer={<>
      <Button variant="outline" onClick={onClose}><T id="documents.upload.cancel">Cancel</T></Button>
      <Button disabled={busy || !file} onClick={() => void save()}><T id="documents.upload.save">Upload</T></Button>
    </>}>
    <ErrorText message={error} />
    <UploadDropZone label="Document File" accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.heic"
      prompt={<T id="documents.upload.drop">Choose or drop a file</T>} files={file ? [file] : []}
      onFiles={(picked) => { const chosen = picked[0] ?? null; setFile(chosen); if (chosen && !name) setName(chosen.name); }} />
    <label><T id="documents.upload.name">Name</T><input value={name} onChange={(event) => setName(event.target.value)} /></label>
    <label><T id="documents.upload.type">Type</T><Dropdown value={type} onValueChange={(next) => setType(next as DocumentType)}>
      {documentTypes.map((entry) => <option key={entry} value={entry}>{documentTypeLabels[entry]}</option>)}
    </Dropdown></label>
    {proposal ? <>
      <p className="muted"><T id="documents.upload.proposal-hint">A proposal is a Word (.docx) file or a PDF, added to its event's proposals.</T></p>
      <EventPicker value={event} onChange={setEvent} />
    </> : <RecordPicker value={link} onChange={setLink} />}
  </DetailDrawer>;
}

