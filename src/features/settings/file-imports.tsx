import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { extractBeo, eventFromSummary, type BeoImportDraft } from "../../../shared/beo-import";
import { proposalDate, proposalTime } from "../../../shared/beo-from-proposal";
import { NoAccess } from "../../components/shared/no-access";
import { developerLink, mySettingsLink } from "../../../shared/settings-tabs";
import { suggestCatalog, unmatchedLines, type ProposalMapping } from "../../../shared/proposal-mapping";
import { checkProposalFiles, lostLeadRefusal, takesNewVersions } from "../../../shared/proposals";
import { pipelineOptions, type PipelineStatus } from "../../../shared/pipeline";
import {
  importOutcomeLabels,
  matchByName,
  matchByText,
  matchEvent,
  newLeadProblem,
  outcomesCsv,
  pairFiles,
  parseFileName,
  type FileOutcome,
  type NewLeadDraft,
} from "../../../shared/import-file-match";
import { counted, plural } from "../../../shared/plural";
import { useResource } from "../../app/useResource";
import { usePermissions } from "../../app/permissions";
import { LabelT, Plural, T } from "../../app/copy";
import { Button, ErrorText, FormDrawer, LoadingSkeleton, PageHeader, Section, UploadDropZone } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { StatusPill } from "../../components/ui/status-pill";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { allPages, eventsApi, venuesApi } from "../../services/core";
import { importsApi } from "../../services/imports";
import { leadsApi } from "../../services/leads";
import { proposalsApi, uploadProposalVersion } from "../../services/proposals";
import { beoApi } from "../../services/beo";
import { uploadDocument } from "../../services/documents";
import { useUploadError } from "../common/upload-error";
import { readBeoFile } from "../beo/beo-import-read";
import { BeoReviewFields, reviewedValues, reviewOf, type Review } from "../beo/import-beo";
import { parseProposalDocx, type ProposalBlock } from "../sales/proposal-docx";
import { readProposalPdf } from "../sales/proposal-pdf";
import { extractProposalTemplate } from "../sales/proposal-template-rules";
import { ProposalReviewFields, pointedBlocks } from "../sales/proposal-review";
import { TimeInput } from "../../components/shared/time-input";
import { date as eventDay } from "../events/event-format";
import "../inventory/inventory.css";
import "./imports.css";

// Bulk file imports on Developer › Imports, for a Software Engineer: many proposal
// files or many BEO files at once. Each file is read in the browser (Word, or a
// PDF through the PDF layout reader) and matched to its event from its
// name ("Luana_ Holiday Party 12.5.docx") and, failing that, its text; a review
// lists every file with its event (searchable, or Skip) and the fields read
// from it. A file whose event isn't in Flowbase defaults to "Create
// new lead", its details filled from the file and editable; it needs a title
// and a date. Every file must be matched, created or skipped before Confirm.
// Nothing is stored until then; Confirm goes through the usual upload and
// import paths (and saves a proposal's reviewed mapping), and a summary lists
// each file's outcome, downloadable as CSV.

const SKIP = "skip";
const NEW = "new";
const noAccess = <NoAccess backTo={mySettingsLink} title={<T id="imports.files.no-access">You don't have access to Imports.</T>} />;

function useAllEvents() {
  return useResource(["events", "file-import"], () => allPages((cursor) => eventsApi.list({}, cursor)), { reference: true });
}
// A record a file can go on: an event (a BEO) or a lead (a proposal).
type FileRecord = { id: string; title: string; date: string; status: string };
// Every lead, as the records proposal files are matched to. A lead with no
// date yet has none to match by.
function useAllLeads() {
  return useResource(["leads", "file-import"], async (): Promise<FileRecord[]> =>
    (await allPages((cursor) => leadsApi.list({}, cursor))).map((lead) => ({
      id: lead.id, title: lead.eventName || lead.name, date: lead.eventDate ?? "", status: lead.status,
    })), { reference: true });
}

const eventText = (event: Pick<FileRecord, "title" | "date">) => (event.date ? `${event.title} · ${eventDay(event.date)}` : event.title);

// The searchable event choice of a row: an event, Create new lead, or Skip.
type Choice = { eventId: string | null; skip: boolean; createNew: boolean };
function EventChoice({ label, events, eventId, skip, createNew, onChange }: {
  label: string;
  events: Pick<FileRecord, "id" | "title" | "date">[];
  eventId: string | null;
  skip: boolean;
  createNew: boolean;
  onChange: (choice: Choice) => void;
}) {
  return (
    <Dropdown
      aria-label={label}
      searchable
      value={skip ? SKIP : createNew ? NEW : (eventId ?? "")}
      options={[
        { value: "", label: <T id="imports.files.choose-event">Choose an event</T>, text: "Choose an event" },
        { value: NEW, label: <T id="imports.files.create-new-lead">Create New Lead</T>, text: "Create New Lead" },
        { value: SKIP, label: <T id="imports.files.skip">Skip This File</T>, text: "Skip This File" },
        ...events.map((event) => ({ value: event.id, label: eventText(event), text: eventText(event) })),
      ]}
      onValueChange={(value) => onChange(value === SKIP ? { eventId, skip: true, createNew: false }
        : value === NEW ? { eventId: null, skip: false, createNew: true }
          : { eventId: value || null, skip: false, createNew: false })}
    />
  );
}

// How reading a file went, and how many of the expected fields it gave.
type ReadStatus = "reading" | "read" | "unreadable";
function ReadNote({ status, found, expected }: { status: ReadStatus; found: number; expected: number }) {
  if (status === "reading") return <small role="status" className="muted"><T id="imports.files.status-reading">Reading…</T></small>;
  if (status === "unreadable") return <small className="muted"><T id="imports.files.status-unreadable">{"Couldn't read (no text layer)"}</T></small>;
  return <small className="muted"><Plural id="imports.files.status-read" count={expected} values={{ found, expected }} one="Read ({found} of {expected} field found)" other="Read ({found} of {expected} fields found)" /></small>;
}

// A new lead's details, read from the file and editable before Confirm.
const leadFields: [keyof NewLeadDraft, string][] = [
  ["title", "Title"], ["client", "Client"], ["phone", "Phone"], ["email", "Email"], ["date", "Date"],
  ["startTime", "Start Time"], ["endTime", "End Time"], ["guests", "Guests"], ["address", "Location"], ["eventType", "Event Type"],
];
function NewLeadFields({ label, lead, onChange }: { label: string; lead: NewLeadDraft; onChange: (lead: NewLeadDraft) => void }) {
  const problem = newLeadProblem(lead);
  return (
    <div className="file-import-new-lead" aria-label={`New Lead for ${label}`} role="group">
      {leadFields.map(([key, name]) => {
        const aria = `${name} for ${label}`;
        const set = (value: string) => onChange({ ...lead, [key]: value });
        return (
          <label key={key}>
            <LabelT id="labels.import-new-lead" value={key}>{name}</LabelT>
            {key === "date" ? <input aria-label={aria} type="date" value={lead.date} onChange={(e) => set(e.target.value)} />
              : key === "startTime" || key === "endTime" ? <TimeInput aria-label={aria} value={lead[key]} onChange={(e) => set(e.target.value)} />
                : <input aria-label={aria} value={lead[key]} inputMode={key === "guests" ? "numeric" : undefined} onChange={(e) => set(e.target.value)} />}
          </label>
        );
      })}
      {problem && <p role="alert" className="error-text">{problem}</p>}
    </div>
  );
}
const leadInput = (lead: NewLeadDraft) => ({
  title: lead.title.trim(),
  date: lead.date,
  startTime: /^\d{2}:\d{2}$/.test(lead.startTime) ? lead.startTime : null,
  endTime: /^\d{2}:\d{2}$/.test(lead.endTime) ? lead.endTime : null,
  guestCount: /^\d+$/.test(lead.guests.trim()) ? Number(lead.guests.trim()) : null,
  address: lead.address.trim(),
  eventType: lead.eventType.trim(),
  client: { name: lead.client.trim(), phone: lead.phone.trim(), email: lead.email.trim() },
});

type How = "name" | "text" | "picked" | null;
function MatchNote({ how }: { how: How }) {
  if (how === "picked") return null;
  if (how === "name") return <small className="muted"><T id="imports.files.matched-by-name">Matched by file name</T></small>;
  if (how === "text") return <small className="muted"><T id="imports.files.matched-by-text">Matched by the text</T></small>;
  return <small className="muted"><T id="imports.files.no-match">No match: choose the event or skip</T></small>;
}

function FilePicker({ label, onFiles, busy }: { label: string; onFiles: (files: File[]) => void; busy: boolean }) {
  return (
    <Section title={<T id="imports.files.choose-files">Choose Files</T>}>
      <p className="muted"><T id="imports.files.choose-files-hint">Word (.docx) and PDF files. Nothing is saved until you confirm.</T></p>
      <UploadDropZone label={label} multiple disabled={busy}
        accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        onFiles={(files) => files.length > 0 && onFiles(files)} />
      {busy && <p role="status"><T id="imports.files.reading">Reading the files…</T></p>}
    </Section>
  );
}

// Every file's outcome, and the same as a CSV file.
function OutcomeSummary({ outcomes, name }: { outcomes: FileOutcome[]; name: string }) {
  const counts = useMemo(() => {
    const count = (outcome: FileOutcome["outcome"]) => outcomes.filter((row) => row.outcome === outcome).length;
    return { leads: count("created_lead"), created: count("created"), versions: count("version_added"), replaced: count("replaced"), skipped: count("skipped"), failed: count("failed") };
  }, [outcomes]);
  const download = () => {
    const url = URL.createObjectURL(new Blob([outcomesCsv(outcomes)], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${name} import summary.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Section title={<T id="imports.files.summary">Import Summary</T>}>
      <p role="status">
        {counts.leads > 0 && <><Plural id="imports.files.summary-leads" count={counts.leads} values={{ leads: counts.leads }} one="{leads} lead created, " other="{leads} leads created, " /></>}
        <Plural id="imports.files.summary-counts" count={counts.versions} values={counts} one="{created} created, {versions} version added, {replaced} replaced, {skipped} skipped, {failed} failed." other="{created} created, {versions} versions added, {replaced} replaced, {skipped} skipped, {failed} failed." />
      </p>
      <Button variant="outline" onClick={download}><T id="imports.files.download-csv">Download Summary (CSV)</T></Button>
      <div className="table-scroll">
        <table className="stock-table" aria-label="Import Summary">
          <thead>
            <tr>
              <th><T id="imports.files.column-file">File</T></th>
              <th><T id="imports.files.column-event">Event</T></th>
              <th><T id="imports.files.column-outcome">Outcome</T></th>
              <th><T id="imports.files.column-detail">Detail</T></th>
            </tr>
          </thead>
          <tbody>
            {outcomes.map((row, index) => (
              <tr key={`${row.file}-${index}`}>
                <td>{row.file}</td>
                <td>{row.event}</td>
                <td><LabelT id="labels.import-outcome" value={row.outcome}>{importOutcomeLabels[row.outcome]}</LabelT></td>
                <td>{row.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Page({ title, subtitle, children }: { title: ReactNode; subtitle: ReactNode; children: ReactNode }) {
  return (
    <>
      <PageHeader pageKey="imports.files" eyebrow={<T id="imports.files.imports">Imports</T>} title={title} subtitle={subtitle}>
        <Button asChild variant="outline">
          <Link to={developerLink("imports")}><T id="imports.files.all-imports">All Imports</T></Link>
        </Button>
      </PageHeader>
      {children}
    </>
  );
}

const blockText = (blocks: { text: string; rows?: string[][] }[]) => blocks.map((block) => [block.text, ...(block.rows ?? []).flat()].join(" ")).join("\n");
const unmatchedMessage = "Choose the event for every file, or skip it, before importing.";
const newLeadMessage = "Give every new lead a title and a date before importing.";
// The venues Flowbase knows, so a file's location can name one.
const loadVenues = () => allPages((cursor) => venuesApi.list({}, cursor)).then((rows) => rows.map((venue) => venue.name)).catch(() => [] as string[]);

// ---------- Proposals ----------

// The fields a proposal file is expected to give (the import's "found vs expected").
const proposalExpected = ["client", "phone", "email", "eventDate", "startTime", "endTime", "guestCount", "address", "eventType"] as const;
const PENDING_VERSION = "00000000-0000-4000-8000-000000000000";

// A new lead can start in any status but Lost, which takes no proposal file.
const newLeadStatuses = pipelineOptions().filter(({ value }) => takesNewVersions(value));

type ProposalRow = {
  key: string;
  label: string;
  files: File[];
  title: string;
  eventId: string | null;
  how: How;
  skip: boolean;
  // No event matched, so Confirm creates one from `lead`.
  createNew: boolean;
  lead: NewLeadDraft;
  // The status a new lead starts in.
  leadStatus: PipelineStatus;
  // add: a version on the event's proposal (or the one this import made);
  // new: a proposal of its own.
  mode: "add" | "new";
  problem: string;
  status: ReadStatus;
  blocks: ProposalBlock[];
  mapping: ProposalMapping | null;
};

// What a proposal's mapping read: its fields found (of those expected).
function proposalFound(mapping: ProposalMapping | null) {
  if (!mapping) return 0;
  return proposalExpected.filter((key) => key === "address" ? mapping.fields.address || mapping.fields.venue : mapping.fields[key]).length + (mapping.totalCents !== null ? 1 : 0);
}

// A new lead's details from what the proposal file says.
export function leadFromProposal(mapping: ProposalMapping | null, hintTitle: string, blocks: ProposalBlock[]): NewLeadDraft {
  const value = (key: string) => mapping?.fields[key]?.value ?? "";
  const heading = blocks.find((block) => block.kind === "heading")?.text ?? "";
  return {
    title: hintTitle || heading,
    client: value("client"),
    phone: value("phone"),
    email: value("email"),
    date: proposalDate(value("eventDate")) ?? "",
    startTime: proposalTime(value("startTime")) ?? "",
    endTime: proposalTime(value("endTime")) ?? "",
    guests: value("guestCount"),
    address: [value("venue"), value("address")].filter(Boolean).join(", "),
    eventType: value("eventType"),
  };
}

// Lines with one catalog item of exactly their name are matched to it; the
// rest are left for the review.
function matchExact(mapping: ProposalMapping, catalog: Awaited<ReturnType<typeof proposalsApi.catalogAll>> | null): ProposalMapping {
  if (!catalog) return mapping;
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  return {
    ...mapping,
    lines: mapping.lines.map((line) => {
      const choices = line.kind === "menu" ? catalog.recipes : catalog.items.filter((item) => item.kind === (line.kind === "service" ? "service" : line.kind === "rental" || line.kind === "decor" ? "rental" : "consumable"));
      const exact = suggestCatalog(line.name, choices).filter((item) => same(item.name, line.name));
      return exact.length === 1 ? { ...line, catalogId: exact[0].id } : line;
    }),
  };
}

export function ProposalFileImport() {
  return usePermissions().can("imports.run") ? <ProposalFileImportPage /> : noAccess;
}

function ProposalFileImportPage() {
  // A proposal belongs to a lead: its files are matched to leads.
  const events = useAllLeads();
  const catalog = useResource(["proposal-catalog", "file-import"], () => proposalsApi.catalogAll(), { reference: true });
  const [rows, setRows] = useState<ProposalRow[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [outcomes, setOutcomes] = useState<FileOutcome[] | null>(null);
  const uploadError = useUploadError();
  const list = useMemo(() => events.data ?? [], [events.data]);
  const byId = useMemo(() => new Map(list.map((event) => [event.id, event])), [list]);

  const read = async (files: File[]) => {
    setBusy(true);
    setError("");
    setOutcomes(null);
    const groups = pairFiles(files);
    const empty = { title: "", client: "", phone: "", email: "", date: "", startTime: "", endTime: "", guests: "", address: "", eventType: "" };
    // Every file is listed at once as Reading, then filled in as it is read.
    setRows(groups.map((group) => {
      const hint = parseFileName(group.files[0].name);
      return {
        key: group.base, label: group.files.map((file) => file.name).join(" + "), files: group.files,
        title: hint.title || group.base, eventId: null, how: null, skip: false, createNew: false, lead: empty, leadStatus: "p_creation", mode: "add",
        problem: checkProposalFiles(group.files) ?? "", status: "reading", blocks: [], mapping: null,
      };
    }));
    const venues = await loadVenues();
    for (const group of groups) {
      const hint = parseFileName(group.files[0].name);
      // A version with a Word file is read from it; a PDF-only one from the PDF.
      const word = group.files.find((file) => /\.docx$/i.test(file.name));
      const source = word ?? group.files.find((file) => /\.pdf$/i.test(file.name));
      let blocks: ProposalBlock[] = [];
      let signed = /signed|docusign|executed/i.test(group.base);
      try {
        if (word) blocks = await parseProposalDocx(word);
        else if (source) {
          const read = await readProposalPdf(source);
          blocks = read.blocks;
          signed ||= read.envelope;
        }
      } catch {
        blocks = [];
      }
      const extracted = blocks.length
        ? matchExact(extractProposalTemplate(blocks, PENDING_VERSION, { uploadedAt: new Date().toISOString(), venues }), catalog.data ?? null)
        : null;
      const match = matchEvent(list, hint, blockText(blocks));
      const createNew = !match.eventId;
      setRows((current) => current.map((row) => row.key !== group.base ? row : {
        ...row, eventId: match.eventId, how: match.how, createNew, blocks, mapping: extracted,
        status: blocks.length ? "read" : "unreadable",
        lead: leadFromProposal(extracted, hint.title, blocks),
        leadStatus: signed ? "closed" : "p_creation",
      }));
    }
    setBusy(false);
  };

  const change = (index: number, patch: Partial<ProposalRow>) => setRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  // The reviewed mapping on the new version, as confirming the review screen
  // saves it; a line still unmatched is kept as not tracked.
  const saveMapping = async (proposalId: string, versionId: string, row: ProposalRow) => {
    if (!row.mapping) return "";
    if (row.mapping.totalCents === null) return "The file gave no total, so its review wasn't saved: open the proposal to review it.";
    const lines = row.mapping.lines.map((line) => (unmatchedLines({ ...row.mapping!, lines: [line] }).length ? { ...line, notTracked: true } : line));
    const pointed = pointedBlocks(row.mapping);
    try {
      await proposalsApi.saveMapping(proposalId, { ...row.mapping, versionId, lines, unextractedBlockIds: row.blocks.filter((block) => !pointed.has(block.id)).map((block) => block.id) });
      const untracked = lines.filter((line, index) => line.notTracked && !row.mapping!.lines[index].notTracked).length;
      return untracked ? `${counted(untracked, "line")} with no catalog match ${plural(untracked, "was", "were")} saved as not tracked.` : "";
    } catch (cause) {
      return `The proposal was imported, but its review wasn't saved: ${(cause as Error).message}`;
    }
  };

  const confirm = async () => {
    if (rows.some((row) => !row.skip && !row.createNew && !row.eventId)) return setError(unmatchedMessage);
    if (rows.some((row) => !row.skip && row.createNew && newLeadProblem(row.lead))) return setError(newLeadMessage);
    setBusy(true);
    setError("");
    const done: FileOutcome[] = [];
    // The proposal each event's files go on in this import (one per event).
    const made = new Map<string, string>();
    for (const row of rows) {
      let event: FileRecord | undefined = row.eventId ? byId.get(row.eventId) : undefined;
      const base = () => ({ file: row.label, event: event ? eventText(event) : row.createNew ? row.lead.title : "" });
      if (row.skip) { done.push({ ...base(), outcome: "skipped", detail: "Skipped in the review." }); continue; }
      if (row.problem) { done.push({ ...base(), outcome: "failed", detail: row.problem }); continue; }
      let proposalId: string | undefined;
      let created = false;
      let lead = false;
      try {
        if (row.createNew) {
          const input = leadInput(row.lead);
          const result = await importsApi.createLead({ ...input, status: row.leadStatus });
          event = { id: result.leadId, title: input.title, status: row.leadStatus, date: input.date };
          lead = true;
        }
        if (!event) { done.push({ ...base(), outcome: "failed", detail: "The lead wasn't found." }); continue; }
        if (!takesNewVersions(event.status as PipelineStatus)) { done.push({ ...base(), outcome: "failed", detail: lostLeadRefusal }); continue; }
        if (row.mode === "add") {
          proposalId = made.get(event.id);
          if (!proposalId) {
            const onLead = await proposalsApi.listForLead(event.id);
            proposalId = (onLead.find((proposal) => proposal.active) ?? onLead[0])?.id;
          }
        }
        if (!proposalId) {
          proposalId = (await proposalsApi.create({ leadId: event.id, title: row.title.trim() || event.title })).id;
          created = true;
        }
        made.set(event.id, proposalId);
        const detail = await uploadProposalVersion(proposalId, row.files);
        const versionId = detail.versions.find((version) => version.current)?.id;
        const note = versionId ? await saveMapping(proposalId, versionId, row) : "";
        done.push({ ...base(), outcome: lead ? "created_lead" : created ? "created" : "version_added", detail: note });
      } catch (cause) {
        const reason = uploadError(cause);
        done.push({ ...base(), outcome: "failed", detail: lead ? `The lead was created, but: ${reason}` : created ? `The proposal was created, but: ${reason}` : reason });
      }
    }
    setOutcomes(done);
    setRows([]);
    setBusy(false);
  };

  const reviewing = rows.find((row) => row.key === open);
  return (
    <Page
      title={<T id="imports.files.proposals-title">Import Proposals</T>}
      subtitle={<T id="imports.files.proposals-subtitle-2">{"Many proposal files at once, Word or PDF. A .docx and a PDF with the same name are one version. Each file goes on the event its name (or text) points to, or creates its lead."}</T>}
    >
      {events.error ? <ErrorText message={events.error} /> : !events.data ? <LoadingSkeleton /> : (
        <>
          <PageGrid pageKey="imports.files">
          <Block id="files" name="Files" h={6}>
          <FilePicker label="Proposal Files" onFiles={read} busy={busy} />
          </Block>
          <Block id="review" name="Review" h={14}>
          {rows.length > 0 && (
            <Section title={<T id="imports.files.review">Review</T>}>
              <ErrorText message={error} />
              <div className="table-scroll">
                <table className="stock-table" aria-label="Proposal Files">
                  <thead>
                    <tr>
                      <th><T id="imports.files.column-file">File</T></th>
                      <th><T id="imports.files.column-event">Event</T></th>
                      <th><T id="imports.files.column-title">Title</T></th>
                      <th><T id="imports.files.column-lead-status">Lead Status</T></th>
                      <th><T id="imports.files.column-goes-on">Goes on</T></th>
                      <th><T id="imports.files.column-review">Review</T></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, index) => {
                      const event = row.eventId ? byId.get(row.eventId) : undefined;
                      return [
                        <tr key={row.key} aria-label={row.label}>
                          <td>
                            {row.label}
                            <ReadNote status={row.status} found={proposalFound(row.mapping)} expected={proposalExpected.length + 1} />
                            {row.problem && <p role="alert" className="error-text">{row.problem}</p>}
                          </td>
                          <td>
                            <EventChoice label={`Event for ${row.label}`} events={list} eventId={row.eventId} skip={row.skip} createNew={row.createNew}
                              onChange={(choice) => change(index, { ...choice, how: choice.eventId === row.eventId ? row.how : choice.eventId ? "picked" : null })} />
                            {!row.skip && !row.createNew && <MatchNote how={row.how} />}
                          </td>
                          <td><input aria-label={`Title for ${row.label}`} value={row.title} maxLength={200} onChange={(e) => change(index, { title: e.target.value })} /></td>
                          <td>
                            {/* A new lead starts in the chosen status; a matched one keeps its own. */}
                            {row.createNew && !row.skip
                              ? <Dropdown aria-label={`Lead Status for ${row.label}`} value={row.leadStatus}
                                  options={newLeadStatuses.map(({ value, label }) => ({ value, label, text: label }))}
                                  onValueChange={(value) => change(index, { leadStatus: value as PipelineStatus })} />
                              : event && <StatusPill status={event.status as PipelineStatus} />}
                          </td>
                          <td>
                            <Dropdown aria-label={`Goes on for ${row.label}`} value={row.mode}
                              options={[
                                { value: "add", label: <T id="imports.files.mode-add">{"The Event's Proposal (New Version)"}</T>, text: "The Event's Proposal (New Version)" },
                                { value: "new", label: <T id="imports.files.mode-new">A New Proposal</T>, text: "A New Proposal" },
                              ]}
                              onValueChange={(value) => change(index, { mode: value as "add" | "new" })} />
                          </td>
                          <td>
                            {row.mapping && (
                              <Button variant="outline" aria-label={`Review ${row.label}`} onClick={() => setOpen(row.key)}>
                                <T id="imports.files.review-file">Review</T>
                              </Button>
                            )}
                          </td>
                        </tr>,
                        row.createNew && !row.skip && (
                          <tr key={`${row.key}-lead`} className="file-import-lead-row">
                            <td colSpan={6}><NewLeadFields label={row.label} lead={row.lead} onChange={(lead) => change(index, { lead })} /></td>
                          </tr>
                        ),
                      ];
                    })}
                  </tbody>
                </table>
              </div>
              <Button onClick={confirm} disabled={busy}><T id="imports.files.confirm-proposals">Import Proposals</T></Button>
            </Section>
          )}
          </Block>
          <Block id="summary" name="Import Summary" h={10}>
          {outcomes && <OutcomeSummary outcomes={outcomes} name="Proposals" />}
          </Block>
          </PageGrid>
          {reviewing?.mapping && (
            <FormDrawer size="xl" onClose={() => setOpen(null)}
              title={<T id="imports.files.review-title" values={{ file: reviewing.label }}>{"Review {file}"}</T>}
              description={<T id="imports.files.review-proposal-description">Fix anything read from the file; it is saved with the proposal when you import.</T>}
              onSubmit={() => setOpen(null)}
              saveLabel={<T id="imports.files.review-done">Done</T>}
              cancelLabel={<T id="imports.files.review-close">Close</T>}>
              {catalog.data ? (
                <ProposalReviewFields blocks={reviewing.blocks} draft={reviewing.mapping} catalog={catalog.data} canWrite guestCount={null}
                  onChange={(mapping) => setRows((current) => current.map((row) => (row.key === reviewing.key ? { ...row, mapping } : row)))} />
              ) : catalog.error ? <ErrorText message={catalog.error} /> : <LoadingSkeleton />}
            </FormDrawer>
          )}
        </>
      )}
    </Page>
  );
}

// ---------- BEOs ----------

// The fields a BEO file is expected to give.
const beoExpected = ["title", "date", "client", "address", "guests", "eventType"] as const;
function beoFound(draft: BeoImportDraft | null) {
  if (!draft) return 0;
  return beoExpected.filter((key) => draft.summary[key]).length + (draft.menu.length ? 1 : 0) + (draft.schedule.length ? 1 : 0);
}
// A new lead's details from what the BEO says. Its contacts aren't
// the client, so the client's phone and email start empty.
export function leadFromBeo(draft: BeoImportDraft | null, hintTitle: string): NewLeadDraft {
  const summary = draft ? eventFromSummary(draft) : null;
  return {
    title: summary?.title || hintTitle,
    client: draft?.summary.client ?? "",
    phone: "",
    email: "",
    date: summary?.date ?? "",
    startTime: draft?.schedule[0]?.time ?? "",
    endTime: "",
    guests: summary?.guestCount !== null && summary?.guestCount !== undefined ? String(summary.guestCount) : "",
    address: summary?.address ?? "",
    eventType: summary?.eventType ?? "",
  };
}

type BeoRow = {
  key: string;
  file: File;
  review: Review | null;
  draft: BeoImportDraft | null;
  readError: string;
  status: ReadStatus;
  eventId: string | null;
  how: How;
  skip: boolean;
  createNew: boolean;
  lead: NewLeadDraft;
  // For an event that already has a BEO: replace it, or skip the file.
  replace: boolean;
};

export function BeoFileImport() {
  return usePermissions().can("imports.run") ? <BeoFileImportPage /> : noAccess;
}

function BeoFileImportPage() {
  const events = useAllEvents();
  const withBeo = useResource(["beos", "file-import"], async () => new Set((await beoApi.list({ when: "all" })).rows.map((row) => row.eventId)), { reference: true });
  const [rows, setRows] = useState<BeoRow[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [outcomes, setOutcomes] = useState<FileOutcome[] | null>(null);
  const uploadError = useUploadError();
  const list = useMemo(() => events.data ?? [], [events.data]);
  const byId = useMemo(() => new Map(list.map((event) => [event.id, event])), [list]);
  const hasBeo = (eventId: string | null) => Boolean(eventId && withBeo.data?.has(eventId));

  const read = async (files: File[]) => {
    setBusy(true);
    setError("");
    setOutcomes(null);
    const empty = { title: "", client: "", phone: "", email: "", date: "", startTime: "", endTime: "", guests: "", address: "", eventType: "" };
    const keyed = files.map((file, index) => ({ key: `${index}-${file.name}`, file }));
    setRows(keyed.map(({ key, file }) => ({ key, file, review: null, draft: null, readError: "", status: "reading", eventId: null, how: null, skip: false, createNew: false, lead: empty, replace: false })));
    for (const { key, file } of keyed) {
      const row: Partial<BeoRow> = {};
      const hint = parseFileName(file.name);
      try {
        const blocks = await readBeoFile(file);
        const draft = extractBeo(blocks);
        row.review = reviewOf(file, draft);
        row.draft = draft;
        row.status = "read";
        // The name first; then the BEO's own title and date; then its text.
        let eventId = matchByName(list, hint);
        let how: How = eventId ? "name" : null;
        if (!eventId) {
          const summary = eventFromSummary(draft);
          const [year, month, day] = summary.date ? summary.date.split("-").map(Number) : [null, null, null];
          eventId = matchByName(list, { base: hint.base, title: summary.title, month, day, year }) ?? matchByText(list, blockText(blocks));
          how = eventId ? "text" : null;
        }
        row.eventId = eventId;
        row.how = how;
        row.createNew = !eventId;
        row.lead = leadFromBeo(draft, hint.title);
      } catch (cause) {
        row.readError = (cause as Error).message;
        row.status = "unreadable";
      }
      setRows((current) => current.map((each) => (each.key === key ? { ...each, ...row } : each)));
    }
    setBusy(false);
  };

  const change = (index: number, patch: Partial<BeoRow>) => setRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const confirm = async () => {
    if (rows.some((row) => !row.skip && !row.readError && !row.createNew && !row.eventId)) return setError(unmatchedMessage);
    if (rows.some((row) => !row.skip && !row.readError && row.createNew && newLeadProblem(row.lead))) return setError(newLeadMessage);
    setBusy(true);
    setError("");
    const done: FileOutcome[] = [];
    const given = new Set<string>();
    for (const row of rows) {
      const event = row.eventId ? byId.get(row.eventId) : undefined;
      const base = { file: row.file.name, event: event ? eventText(event) : row.createNew ? row.lead.title : "" };
      if (row.skip) { done.push({ ...base, outcome: "skipped", detail: "Skipped in the review." }); continue; }
      if (row.readError || !row.review) { done.push({ ...base, outcome: "failed", detail: row.readError || "The file couldn't be read." }); continue; }
      if (row.createNew) {
        // The record starts at Closed, with the client read from the file.
        const input = leadInput(row.lead);
        try {
          const result = await beoApi.importFile({
            newEvent: { title: input.title, date: input.date, startTime: input.startTime ?? "12:00", endTime: input.endTime,
              guestCount: input.guestCount, address: input.address, eventType: input.eventType, status: "preparation", client: input.client },
            ...reviewedValues(row.review),
          });
          let detail = input.startTime ? "" : "The file gave no start time, so the event starts at noon.";
          try {
            await uploadDocument(row.file, { name: `BEO - ${input.title}`.slice(0, 200), docType: "beo", recordType: "event", recordId: result.eventId });
          } catch (cause) {
            detail = `The BEO was saved, but the file wasn't stored in Documents: ${uploadError(cause)}`;
          }
          done.push({ ...base, outcome: "created_lead", detail });
        } catch (cause) {
          done.push({ ...base, outcome: "failed", detail: uploadError(cause) });
        }
        continue;
      }
      if (!event) { done.push({ ...base, outcome: "failed", detail: "The event wasn't found." }); continue; }
      const existing = hasBeo(event.id) || given.has(event.id);
      if (existing && !row.replace) {
        done.push({ ...base, outcome: "skipped", detail: given.has(event.id) ? "Another file in this import already gave the event its BEO." : "The event already has a BEO." });
        continue;
      }
      try {
        const result = await beoApi.importFile({ eventId: event.id, replace: existing, ...reviewedValues(row.review) });
        given.add(event.id);
        let detail = "";
        try {
          await uploadDocument(row.file, { name: `BEO - ${event.title}`.slice(0, 200), docType: "beo", recordType: "event", recordId: result.eventId });
        } catch (cause) {
          detail = `The BEO was saved, but the file wasn't stored in Documents: ${uploadError(cause)}`;
        }
        done.push({ ...base, outcome: existing ? "replaced" : "created", detail });
      } catch (cause) {
        done.push({ ...base, outcome: "failed", detail: uploadError(cause) });
      }
    }
    setOutcomes(done);
    setRows([]);
    setBusy(false);
  };

  const reviewing = open !== null ? rows[open] : null;
  return (
    <Page
      title={<T id="imports.files.beos-title">Import BEOs</T>}
      subtitle={<T id="imports.files.beos-subtitle-3">{"Many BEO files at once. Each is read like Import BEO, matched to its event (or creates it, at Closed) and can be reviewed before importing."}</T>}
    >
      {events.error || withBeo.error ? <ErrorText message={events.error ?? withBeo.error ?? ""} /> : !events.data || !withBeo.data ? <LoadingSkeleton /> : (
        <>
          <PageGrid pageKey="imports.files">
          <Block id="files" name="Files" h={6}>
          <FilePicker label="BEO Files" onFiles={read} busy={busy} />
          </Block>
          <Block id="review" name="Review" h={14}>
          {rows.length > 0 && (
            <Section title={<T id="imports.files.review">Review</T>}>
              <ErrorText message={error} />
              <div className="table-scroll">
                <table className="stock-table" aria-label="BEO Files">
                  <thead>
                    <tr>
                      <th><T id="imports.files.column-file">File</T></th>
                      <th><T id="imports.files.column-event">Event</T></th>
                      <th><T id="imports.files.column-existing">Existing BEO</T></th>
                      <th><T id="imports.files.column-review">Review</T></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, index) => [
                      <tr key={row.key} aria-label={row.file.name}>
                        <td>
                          {row.file.name}
                          <ReadNote status={row.status} found={beoFound(row.draft)} expected={beoExpected.length + 2} />
                          {row.readError && <p role="alert" className="error-text">{row.readError}</p>}
                        </td>
                        <td>
                          {!row.readError && row.status !== "reading" && (
                            <>
                              <EventChoice label={`Event for ${row.file.name}`} events={list} eventId={row.eventId} skip={row.skip} createNew={row.createNew}
                                onChange={(choice) => change(index, { ...choice, how: choice.eventId === row.eventId ? row.how : choice.eventId ? "picked" : null })} />
                              {!row.skip && !row.createNew && <MatchNote how={row.how} />}
                            </>
                          )}
                        </td>
                        <td>
                          {!row.skip && !row.createNew && hasBeo(row.eventId) ? (
                            <Dropdown aria-label={`Existing BEO for ${row.file.name}`} value={row.replace ? "replace" : "skip"}
                              options={[
                                { value: "skip", label: <T id="imports.files.existing-skip">Has a BEO: Skip</T>, text: "Has a BEO: Skip" },
                                { value: "replace", label: <T id="imports.files.existing-replace">Has a BEO: Replace</T>, text: "Has a BEO: Replace" },
                              ]}
                              onValueChange={(value) => change(index, { replace: value === "replace" })} />
                          ) : <span className="muted">—</span>}
                        </td>
                        <td>
                          {row.review && (
                            <Button variant="outline" aria-label={`Review ${row.file.name}`} onClick={() => setOpen(index)}>
                              <T id="imports.files.review-file">Review</T>
                            </Button>
                          )}
                        </td>
                      </tr>,
                      row.createNew && !row.skip && !row.readError && (
                        <tr key={`${row.key}-lead`} className="file-import-lead-row">
                          <td colSpan={4}><NewLeadFields label={row.file.name} lead={row.lead} onChange={(lead) => change(index, { lead })} /></td>
                        </tr>
                      ),
                    ])}
                  </tbody>
                </table>
              </div>
              <Button onClick={confirm} disabled={busy}><T id="imports.files.confirm-beos">Import BEOs</T></Button>
            </Section>
          )}
          </Block>
          <Block id="summary" name="Import Summary" h={10}>
          {outcomes && <OutcomeSummary outcomes={outcomes} name="BEOs" />}
          </Block>
          </PageGrid>
          {reviewing?.review && open !== null && (
            <FormDrawer size="xl" onClose={() => setOpen(null)}
              title={<T id="imports.files.review-title" values={{ file: reviewing.file.name }}>{"Review {file}"}</T>}
              description={<T id="imports.files.review-description">Fix or skip anything; it is saved when you import the BEOs.</T>}
              onSubmit={() => setOpen(null)}
              saveLabel={<T id="imports.files.review-done">Done</T>}
              cancelLabel={<T id="imports.files.review-close">Close</T>}>
              <BeoReviewFields review={reviewing.review} onChange={(review) => change(open, { review })} />
            </FormDrawer>
          )}
        </>
      )}
    </Page>
  );
}
