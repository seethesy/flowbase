import { useState } from "react";
import { Link } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { FileText, Info, LayoutGrid, List } from "lucide-react";
import { Dropdown } from "../../components/ui/Dropdown";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { EmptyState, FilterBar, PageHeader, SearchInput, ErrorText, rowOpenProps, TablePlaceholder, useJustCreated, useLoadingHold, usePhone } from "../../components/shared";
import { useFilterSet } from "../../components/filter-row";
import { LoadMore, useWholeList } from "../../app/paging";
import { useResource } from "../../app/useResource";
import { usePermissions } from "../../app/permissions";
import { LabelT, T, useCopy } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { proposalsApi } from "../../services/proposals";
import { isAdminRole } from "../../../shared/access";
import { proposalPath, type ProposalLibraryFile } from "../../../shared/proposals";
import { pipelineOptions } from "../../../shared/pipeline";
import { NewProposalButton } from "./new-proposal";
import { GenerateBeoButton, useGenerateBeo } from "../beo/generate-from-proposal";
import { DeleteProposalButton } from "./delete-proposal";
import { ActiveProposalBadge, MakeActiveButton } from "./active-proposal";
import "./proposal-library.css";
import { companySettingsLink } from "../../../shared/settings-tabs";
import { formatBusinessDate } from "../../../shared/time";
import { FilterItem, LayoutItem } from "../../app/live-edit/layout-row";

// The Proposals library: every proposal with its latest
// uploaded version's files, as a list or a grid; one with no upload yet shows
// "No file yet". No event details beyond its name. A proposal is renamed on its
// event page; New proposal adds one. Clicking anywhere on
// a row or card opens the proposal's page; the file type is a plain label, never
// a download (Download is on the proposal page). The event's
// Active proposal wears a green pill, the others offer "Make Active".
type View = "list" | "grid";
const viewKey = (userId: string | undefined) => `flowbase.proposals.view.${userId ?? "anonymous"}`;
// Browser storage can be missing or blocked; the list view is the fallback.
const readView = (userId: string | undefined): View => {
  try { return localStorage.getItem(viewKey(userId)) === "grid" ? "grid" : "list"; }
  catch { return "list"; }
};
const writeView = (userId: string | undefined, view: View) => {
  try { localStorage.setItem(viewKey(userId), view); } catch { /* not remembered */ }
};
const uploadedOn = (row: ProposalLibraryFile) => (row.uploadedAt ? formatBusinessDate(row.uploadedAt) : "—");

function Labels({ row }: { row: ProposalLibraryFile }) {
  return <span className="proposal-file-labels">
    {row.active && <ActiveProposalBadge />}
    {row.final && <span className="badge proposal-file-final"><T id="proposals.library.final">Final</T></span>}
    {/* An older Word draft that isn't ready to send. */}
    {row.unfinished && <span className="badge proposal-file-unfinished"><T id="proposals.library.unfinished">Unfinished</T></span>}
  </span>;
}

// The file types as plain labels; the row around them opens the page.
function FileTypes({ row }: { row: ProposalLibraryFile }) {
  if (!row.docx && !row.pdf) return <span className="proposal-file-links muted"><T id="proposals.library.no-file-yet">No file yet</T></span>;
  return <span className="proposal-file-links">
    {row.docx && <span className="proposal-file-type"><T id="proposals.library.docx">DOCX</T></span>}
    {row.pdf && <span className="proposal-file-type"><T id="proposals.library.pdf">PDF</T></span>}
  </span>;
}

// For an event with no BEO yet. A version that needs its review first opens on
// the proposal's page, where the review is.
function GenerateBeo({ row, onChanged }: { row: ProposalLibraryFile; onChanged: () => void }) {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const { busy, generate } = useGenerateBeo({ onNeedsReview: () => navigate(proposalPath(row.proposalId)), onChanged, setError });
  const event = row.event;
  if (!row.mayGenerateBeo || !event) return null;
  return <>
    <GenerateBeoButton busy={busy} onClick={() => void generate({ id: row.proposalId, eventId: event.id })} />
    <ErrorText message={error} />
  </>;
}

// A row action for the Admin and the record's salesperson.
const DeleteProposal = ({ row, onDeleted }: { row: ProposalLibraryFile; onDeleted: () => void }) =>
  <DeleteProposalButton proposal={{ id: row.proposalId, title: row.title, canDelete: row.canDelete }} onDeleted={onDeleted} />;

const EventName = ({ row }: { row: ProposalLibraryFile }) =>
  <span className="proposal-file-event">{row.event?.name ?? row.lead.name}</span>;

export function ProposalLibrary() {
  const navigate = useNavigate();
  const openRow = (row: ProposalLibraryFile) => rowOpenProps(() => navigate(proposalPath(row.proposalId)));
  const searchPlaceholder = useCopy("proposals.library.search.placeholder", "Search proposals");
  const listLabel = useCopy("proposals.library.list-view", "List");
  const gridLabel = useCopy("proposals.library.grid-view", "Grid");
  const { actor } = usePermissions();
  // The search and filters work on the rows that are in, and cover every
  // proposal once the last portion is.
  const files = useWholeList(["proposals", "files"], proposalsApi.files);
  const firstLoad = useLoadingHold(!files.data && !files.error);
  const phone = usePhone();
  // The proposal just added glows in the list.
  const fresh = useJustCreated();
  // With no default structured proposal template, the Admin is
  // asked to set one up.
  const isAdmin = isAdminRole(actor?.role);
  const template = useResource(["proposals", "template"], proposalsApi.templateStatus, { enabled: isAdmin });
  const [view, setView] = useState<View>(() => readView(actor?.userId));
  const [search, setSearch] = useState("");
  const [uploaded, setUploaded] = useState("");
  // The status of the proposal's lead: a proposal has none of its own.
  const [status, setStatus] = useState("");
  const filters = useFilterSet({ search: [search, setSearch, ""], status: [status, setStatus, ""], uploaded: [uploaded, setUploaded, ""] });
  const choose = (next: View) => { setView(next); writeView(actor?.userId, next); };
  const all = files.data ?? [];
  const term = search.trim().toLowerCase();
  const rows = all.filter((row) =>
    (!term || `${row.title} ${row.docx?.fileName ?? ""} ${row.pdf?.fileName ?? ""}`.toLowerCase().includes(term)) &&
    (!status || row.lead.status === status) &&
    (!uploaded || (row.uploadedAt !== null && Date.parse(row.uploadedAt) >= Date.now() - Number(uploaded) * 86_400_000)));
  return <>
    <PageHeader pageKey="proposals.library" title={<T id="proposals.library.title">Proposals</T>}
      subtitle={<T id="proposals.library.every-proposal">Every proposal, with its latest file.</T>}>
      <LayoutItem id="proposal-library.new-proposal" name="New Proposal"><NewProposalButton onCreated={() => files.reload()} /></LayoutItem>
      {/* a quiet switch, so New proposal is the one primary button. */}
      <LayoutItem id="proposal-library.view" name="List or Grid"><SegmentedControl quiet label="View" value={view} onChange={choose}
        options={[{ value: "list", label: listLabel, icon: <List size={14} /> }, { value: "grid", label: gridLabel, icon: <LayoutGrid size={14} /> }]} /></LayoutItem>
    </PageHeader>
    <PageGrid pageKey="proposals.library">
    <Block id="files" name="Proposal Files" h={20}>
    <FilterBar actionsOf="proposals.library.files" state={filters}>
      <FilterItem id="proposals.library.search.placeholder" name="Search Box" keys={["search"]}>
        <SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="proposals.library.search.placeholder" />
      </FilterItem>
      <FilterItem id="proposal-library.status" name="Lead Status" keys={["status"]}><Dropdown aria-label="Lead Status" value={status} onValueChange={setStatus}
        options={[{ value: "", label: <T id="proposals.library.all-statuses">All Statuses</T>, text: "All Statuses" },
          ...pipelineOptions().map(({ value, label }) => ({ value, label: <LabelT id="labels.pipeline-status" value={value}>{label}</LabelT>, text: label }))]} /></FilterItem>
      <FilterItem id="proposal-library.uploaded" name="Uploaded" keys={["uploaded"]}><Dropdown aria-label="Uploaded" value={uploaded} onValueChange={setUploaded}>
        <option value="">Any Time</option><option value="7">Last 7 Days</option><option value="90">Last 90 Days</option>
      </Dropdown></FilterItem>
    </FilterBar>
    {/* only when there is no default structured template, which the
        proposal editor starts from; a notice, not loose text. */}
    {isAdmin && template.data && !template.data.structured && <p role="status" className="proposal-template-missing">
      <Info size={14} aria-hidden="true" />
      <span>
        <T id="proposals.library.no-structured-template">No default proposal template yet, so the proposal editor has nothing to start from.</T>{" "}
        <Link to={companySettingsLink("templates")}><T id="proposals.library.set-up-template">Set one up in Company Settings › Company › Templates</T></Link>
      </span>
    </p>}
    <ErrorText message={files.error} />
    {firstLoad ? <TablePlaceholder tableClassName="proposal-file-table" rowsKey="proposals.library" phone={phone || view !== "list"} columns={[
        <T key="name" id="proposals.library.name">Name</T>, <T key="file" id="proposals.library.file">File</T>,
        <T key="uploaded" id="proposals.library.uploaded">Uploaded</T>, <T key="event" id="proposals.library.event">Event</T>,
        <span key="actions" className="sr-only"><T id="proposals.library.actions">Actions</T></span>]} />
      : !rows.length ? files.complete && <EmptyState icon={FileText} title={<T id="proposals.library.no-proposals">No proposals</T>} />
      : view === "list"
        ? <div className="table-scroll"><table className="proposal-file-table" aria-label="Proposal Files">
          <thead><tr>
            <th><T id="proposals.library.name">Name</T></th>
            <th><T id="proposals.library.file">File</T></th>
            <th><T id="proposals.library.uploaded">Uploaded</T></th>
            <th><T id="proposals.library.event">Event</T></th>
            <th><span className="sr-only"><T id="proposals.library.actions">Actions</T></span></th>
          </tr></thead>
          <tbody>{rows.map((row) => <tr key={row.proposalId} className={fresh.has(row.proposalId) ? "table-row-openable table-row--created" : "table-row-openable"} tabIndex={0}
            aria-label={`Open ${row.title}`} {...openRow(row)}>
            {/* Renamed only on the event page, never here. */}
            <td>{row.title} <Labels row={row} /></td>
            <td><FileTypes row={row} /></td>
            <td>{uploadedOn(row)}</td>
            <td><EventName row={row} /></td>
            <td><span className="proposal-file-actions">
              <MakeActiveButton proposal={{ id: row.proposalId, title: row.title, active: row.active }} onChanged={() => files.reload()} />
              <GenerateBeo row={row} onChanged={() => files.reload()} /><DeleteProposal row={row} onDeleted={() => files.reload()} />
            </span></td>
          </tr>)}</tbody>
        </table></div>
        : <ul className="proposal-file-grid" aria-label="Proposal Files">{rows.map((row) => <li key={row.proposalId}
          className={fresh.has(row.proposalId) ? "proposal-file-card proposal-file-card--openable created-glow" : "proposal-file-card proposal-file-card--openable"} tabIndex={0} {...openRow(row)}>
          <FileText size={28} aria-hidden />
          <strong>{row.title}</strong>
          <Labels row={row} />
          <FileTypes row={row} />
          <span className="proposal-file-date">{uploadedOn(row)}</span>
          <EventName row={row} />
          <MakeActiveButton proposal={{ id: row.proposalId, title: row.title, active: row.active }} onChanged={() => files.reload()} />
          <GenerateBeo row={row} onChanged={() => files.reload()} />
          <DeleteProposal row={row} onDeleted={() => files.reload()} />
        </li>)}</ul>}
    <LoadMore list={files} />
    </Block>
    </PageGrid>
  </>;
}
