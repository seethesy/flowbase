import { Dropdown } from "../../components/ui/Dropdown";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ProposalVersion } from "../../../shared/proposals";
import { proposalLineKinds, suggestCatalog, type ProposalLine, type ProposalMapping } from "../../../shared/proposal-mapping";
import { Button, FormField, LoadingSkeleton, ErrorText } from "../../components/shared";
import { Dialog } from "../../components/shared/dialog";
import { queryClient } from "../../app/queryClient";
import { proposalsApi } from "../../services/proposals";
import { parseProposalDocx, type ProposalBlock } from "./proposal-docx";
import { parseProposalPdf } from "./proposal-pdf";
import { allPages, venuesApi } from "../../services/core";
import { carryPreviousProposalReview, extractProposalTemplate } from "./proposal-template-rules";
import { RoundCheck } from "../../components/ui/round-check";
import { T, useCopy } from "../../app/copy";
import { scrollMotion } from "../../app/motion";

const fieldLabels: Record<string, string> = {
  // The client's name, phone and email, and the price per guest (cents).
  client: "Client", phone: "Phone", email: "Email",
  eventDate: "Event Date", startTime: "Start Time", endTime: "End Time",
  venue: "Venue", address: "Address", guestCount: "Guest Count",
  eventType: "Event Type", serviceType: "Service Type", foodServiceStyle: "Food Service Style",
  pricePerGuest: "Price Per Guest (Cents)",
};
const newLine = (guestCount: number | null): ProposalLine => ({
  id: crypto.randomUUID(), kind: "menu", section: "", name: "", notes: "",
  quantity: guestCount, sourceBlockId: null, catalogId: null, notTracked: false,
});

// The review of a version read from a file, before its BEO is made.
export function ProposalReviewDialog({ proposalId, version, canWrite, onClose, onSaved }: {
  proposalId: string; version: ProposalVersion; canWrite: boolean; onClose: () => void; onSaved: () => void;
}) {
  return (
    <Dialog open size="lg" onClose={onClose} title={<T id="proposal-more.review.heading">Review the Current Version</T>}
      description={<T id="proposal-more.review.hint">Check the values read from the file. The BEO is made from them.</T>}>
      <ProposalReview key={version.id} id={proposalId} version={version} canWrite={canWrite} guestCount={null} onSaved={onSaved} />
    </Dialog>
  );
}

function ProposalReview({ id, version, canWrite, guestCount, onSaved }: { id: string; version: ProposalVersion; canWrite: boolean; guestCount: number | null; onSaved: () => void }) {
  // A version with a Word file is read from it; a PDF-only version
  // through the shared PDF layout reader.
  const source = version.docx ? { url: version.docx.url, parse: parseProposalDocx } : version.pdf ? { url: version.pdf.url, parse: parseProposalPdf } : null;
  const downloadUrl = useRef(source);
  downloadUrl.current = source;
  const [blocks, setBlocks] = useState<ProposalBlock[] | null>(null);
  const [draft, setDraft] = useState<ProposalMapping | null>(null);
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof proposalsApi.catalog>> | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.all([
      downloadUrl.current ? fetch(downloadUrl.current.url).then((response) => {
        if (!response.ok) throw new Error("The proposal file could not be downloaded.");
        return response.blob();
      }).then(downloadUrl.current.parse).catch(() => [] as ProposalBlock[]) : Promise.resolve([] as ProposalBlock[]),
      proposalsApi.mapping(id), proposalsApi.previousMapping(id), proposalsApi.catalog(id),
      allPages((cursor) => venuesApi.list({}, cursor)).catch(() => []),
    ]).then(([parsed, saved, previous, choices, venues]) => {
      if (!active) return;
      setBlocks(parsed);
      const extracted = extractProposalTemplate(parsed, version.id, { uploadedAt: version.uploadedAt, venues: venues.map((venue) => venue.name) });
      setDraft(saved?.versionId === version.id ? saved : carryPreviousProposalReview(extracted, previous));
      setCatalog(choices);
    }).catch((cause) => { if (active) setError((cause as Error).message); });
    return () => { active = false; };
  }, [id, version.id, version.uploadedAt]);
  if (error && !draft) return <ErrorText message={error} />;
  if (!blocks || !draft || !catalog) return <LoadingSkeleton />;
  const pointed = pointedBlocks(draft);
  const unextracted = blocks.filter((block) => !pointed.has(block.id));
  return <ProposalReviewFields blocks={blocks} draft={draft} onChange={setDraft} catalog={catalog} canWrite={canWrite} guestCount={guestCount}>
    <ErrorText message={error} />
    {canWrite && <Button shortcut="save" disabled={saving} onClick={async () => {
      setSaving(true); setError("");
      try {
        const saved = await proposalsApi.saveMapping(id, { ...draft, unextractedBlockIds: unextracted.map((block) => block.id) });
        setDraft(saved);
        queryClient.setQueryData(["proposal-mapping", id, version.number], saved);
        onSaved();
      }
      catch (cause) { setError((cause as Error).message); }
      finally { setSaving(false); }
    }}><T id="proposal-review.proposal-review.save-review">Save Review</T></Button>}
  </ProposalReviewFields>;
}

// The blocks a value points at (shown as Mapped, the rest Not extracted).
export function pointedBlocks(draft: ProposalMapping) {
  return new Set([
    ...Object.values(draft.fields).map((field) => field.sourceBlockId),
    ...draft.lines.map((line) => line.sourceBlockId),
    ...draft.staffing.map((line) => line.sourceBlockId),
    ...draft.timeline.map((line) => line.sourceBlockId),
    ...draft.charges.map((line) => line.sourceBlockId),
    ...draft.paymentSchedule.map((line) => line.sourceBlockId),
  ]);
}

// The document beside the values read from it, each value editable and pointing
// at its source block. The review dialog saves it for the BEO; the bulk
// proposal import shows it per file and saves it with the import.
export function ProposalReviewFields({ blocks, draft, onChange: setDraft, catalog, canWrite, guestCount, children }: {
  blocks: ProposalBlock[];
  draft: ProposalMapping;
  onChange: (draft: ProposalMapping) => void;
  catalog: { recipes: { id: string; name: string }[]; items: { id: string; name: string; kind: string; subtype: string | null }[] };
  canWrite: boolean;
  guestCount: number | null;
  children?: ReactNode;
}) {
  const sectionForExampleMainsPlaceholder = useCopy("proposal-review.proposal-review.section-for-example-mains.placeholder", "Section (for example, Mains)");
  const itemNamePlaceholder = useCopy("proposal-review.proposal-review.item-name.placeholder", "Item name");
  const notesPlaceholder = useCopy("proposal-review.proposal-review.notes.placeholder", "Notes");
  const positionPlaceholder = useCopy("proposal-review.proposal-review.position.placeholder", "Position");
  const patchLine = (index: number, patch: Partial<ProposalLine>) =>
    setDraft({ ...draft, lines: draft.lines.map((line, at) => at === index ? { ...line, ...patch } : line) });
  const sourceSelect = (value: string | null, onChange: (next: string | null) => void) => (
    <span className="proposal-source-picker"><Dropdown aria-label="Source Paragraph" value={value ?? ""} disabled={!canWrite} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">Manual Entry</option>
      {blocks.map((block) => <option key={block.id} value={block.id}>{block.id}: {block.text.slice(0, 70)}</option>)}
    </Dropdown>{value && <button type="button" onClick={() => document.getElementById(value)?.scrollIntoView({ behavior: scrollMotion() })}><T id="proposal-review.source-select.view-source">View Source</T></button>}</span>
  );
  const pointed = pointedBlocks(draft);
  const unextracted = blocks.filter((block) => !pointed.has(block.id));
  const listSection = (key: "timeline" | "charges" | "paymentSchedule", title: string) => (
    <section><h4>{title}</h4>
      {draft[key].map((entry, index) => <div className="proposal-review-entry" key={index}>
        <input aria-label={`${title} ${index + 1}`} value={entry.value} disabled={!canWrite} onChange={(e) => setDraft({ ...draft, [key]: draft[key].map((line, at) => at === index ? { ...line, value: e.target.value } : line) })} />
        {sourceSelect(entry.sourceBlockId, (sourceBlockId) => setDraft({ ...draft, [key]: draft[key].map((line, at) => at === index ? { ...line, sourceBlockId } : line) }))}
        {canWrite && <Button variant="outline" onClick={() => setDraft({ ...draft, [key]: draft[key].filter((_, at) => at !== index) })}><T id="proposal-review.list-section.remove">Remove</T></Button>}
      </div>)}
      {canWrite && <Button variant="outline" onClick={() => setDraft({ ...draft, [key]: [...draft[key], { value: "", sourceBlockId: null }] })}><T id="proposal-review.list-section.add-line" values={{ title: title.toLowerCase() }}>{"Add {title} Line"}</T></Button>}
    </section>
  );
  return <div className="proposal-review">
    <section className="proposal-document" aria-label="Proposal Document">
      <h3><T id="proposal-review.proposal-review.document">Document</T></h3>
      {blocks.map((block) => <div key={block.id} id={block.id} className={`proposal-source ${pointed.has(block.id) ? "extracted" : "not-extracted"}`}>
        <small>{pointed.has(block.id) ? <T id="proposal-review.proposal-review.mapped" values={{ id: block.id }}>{"{id} · Mapped"}</T> : <T id="proposal-review.proposal-review.not-extracted" values={{ id: block.id }}>{"{id} · Not extracted"}</T>}</small>
        {block.kind === "heading" ? <h4>{block.text}</h4> : <p>{block.text}</p>}
      </div>)}
    </section>
    <div className="proposal-review-values">
      <h3><T id="proposal-review.proposal-review.review-and-map">Review and Map</T></h3>
      <p className="muted"><T id="proposal-review.proposal-review.confirm-each-value-against-the">Confirm each value against the document. Add lines that were not extracted.</T></p>
      <FormField label={<T id="proposal-review.proposal-review.proposal-total-usd">Proposal Total (USD) *</T>}><input aria-label="Proposal Total (USD) *" type="number" min="0" step="0.01" value={draft.totalCents === null ? "" : (draft.totalCents / 100).toFixed(2)} disabled={!canWrite} onChange={(e) => setDraft({ ...draft, totalCents: e.target.value === "" ? null : Math.round(Number(e.target.value) * 100) })} /></FormField>
      <section><h4><T id="proposal-review.proposal-review.event-details">Event Details</T></h4>
        {Object.entries(fieldLabels).map(([key, label]) => <div className="proposal-review-entry" key={key}>
          <FormField label={label}><input value={draft.fields[key]?.value ?? ""} disabled={!canWrite} onChange={(e) => setDraft({ ...draft, fields: { ...draft.fields, [key]: { value: e.target.value, sourceBlockId: draft.fields[key]?.sourceBlockId ?? null } } })} /></FormField>
          {sourceSelect(draft.fields[key]?.sourceBlockId ?? null, (sourceBlockId) => setDraft({ ...draft, fields: { ...draft.fields, [key]: { value: draft.fields[key]?.value ?? "", sourceBlockId } } }))}
        </div>)}
      </section>
      <section><h4><T id="proposal-review.proposal-review.menu-rentals-decor-services-and">Menu, Rentals, Decor, Services and Supplies</T></h4>
        {draft.lines.map((line, index) => {
          const choices = line.kind === "menu" ? catalog.recipes : catalog.items.filter((item) =>
            item.kind === (line.kind === "service" ? "service" : line.kind === "supply" || line.kind === "drink" ? "consumable" : "rental") &&
            (line.kind !== "supply" || item.subtype === "supply") && (line.kind !== "drink" || item.subtype === "bar"),
          );
          const suggested = suggestCatalog(line.name, choices);
          return <div className="proposal-mapping-line" key={line.id}>
            <Dropdown aria-label="Line Kind" value={line.kind} disabled={!canWrite} onChange={(e) => patchLine(index, { kind: e.target.value as ProposalLine["kind"], catalogId: null })}>{proposalLineKinds.map((kind) => <option key={kind} value={kind}>{kind}</option>)}</Dropdown>
            <input aria-label="Section" placeholder={sectionForExampleMainsPlaceholder} data-copy-id="proposal-review.proposal-review.section-for-example-mains.placeholder" value={line.section} disabled={!canWrite} onChange={(e) => patchLine(index, { section: e.target.value })} />
            <input aria-label="Line Name" placeholder={itemNamePlaceholder} data-copy-id="proposal-review.proposal-review.item-name.placeholder" value={line.name} disabled={!canWrite} onChange={(e) => patchLine(index, { name: e.target.value })} />
            <input aria-label="Notes" placeholder={notesPlaceholder} data-copy-id="proposal-review.proposal-review.notes.placeholder" value={line.notes} disabled={!canWrite} onChange={(e) => patchLine(index, { notes: e.target.value })} />
            <input aria-label="Planned Quantity" type="number" min="0" value={line.quantity ?? ""} disabled={!canWrite} onChange={(e) => patchLine(index, { quantity: e.target.value ? Number(e.target.value) : null })} />
            {sourceSelect(line.sourceBlockId, (sourceBlockId) => patchLine(index, { sourceBlockId }))}
            <Dropdown aria-label={`Catalog match for ${line.name || "new line"}`} value={line.catalogId ?? ""} disabled={!canWrite || line.notTracked} onChange={(e) => patchLine(index, { catalogId: e.target.value || null })}>
              <option value="">Choose a match…</option>
              {suggested.map((item) => <option key={item.id} value={item.id}>Suggested: {item.name}</option>)}
              {choices.filter((item) => !suggested.some((match) => match.id === item.id)).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </Dropdown>
            <label><RoundCheck checked={line.notTracked} disabled={!canWrite} onChange={(e) => patchLine(index, { notTracked: e.target.checked, catalogId: null })} /><T id="proposal-review.proposal-review.not-tracked">{" Not Tracked"}</T></label>
            {canWrite && <Button variant="outline" onClick={() => setDraft({ ...draft, lines: draft.lines.filter((_, at) => at !== index) })}><T id="proposal-review.proposal-review.remove-line">Remove Line</T></Button>}
          </div>;
        })}
        {canWrite && <Button variant="outline" onClick={() => setDraft({ ...draft, lines: [...draft.lines, newLine(guestCount)] })}><T id="proposal-review.proposal-review.add-line">Add Line</T></Button>}
      </section>
      <section><h4><T id="proposal-review.proposal-review.staffing">Staffing</T></h4>
        {draft.staffing.map((line, index) => <div className="proposal-review-entry" key={index}>
          <input aria-label="Staff Position" placeholder={positionPlaceholder} data-copy-id="proposal-review.proposal-review.position.placeholder" value={line.position} disabled={!canWrite} onChange={(e) => setDraft({ ...draft, staffing: draft.staffing.map((item, at) => at === index ? { ...item, position: e.target.value } : item) })} />
          <input aria-label="Staff Count" type="number" min="1" max="30" value={line.count} disabled={!canWrite} onChange={(e) => setDraft({ ...draft, staffing: draft.staffing.map((item, at) => at === index ? { ...item, count: Number(e.target.value) } : item) })} />
          {sourceSelect(line.sourceBlockId, (sourceBlockId) => setDraft({ ...draft, staffing: draft.staffing.map((item, at) => at === index ? { ...item, sourceBlockId } : item) }))}
          {canWrite && <Button variant="outline" onClick={() => setDraft({ ...draft, staffing: draft.staffing.filter((_, at) => at !== index) })}><T id="proposal-review.proposal-review.remove">Remove</T></Button>}
        </div>)}
        {canWrite && <Button variant="outline" onClick={() => setDraft({ ...draft, staffing: [...draft.staffing, { position: "", count: 1, notes: "", sourceBlockId: null }] })}><T id="proposal-review.proposal-review.add-staffing-line">Add Staffing Line</T></Button>}
      </section>
      {listSection("timeline", "Timeline")}
      {listSection("charges", "Charges and Totals")}
      {listSection("paymentSchedule", "Payment Schedule")}
      <section><h4><T id="proposal-review.proposal-review.not-extracted-2">Not Extracted</T></h4><ul>{unextracted.map((block) => <li key={block.id}><a href={`#${block.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(block.id)?.scrollIntoView({ behavior: scrollMotion() }); }}>{block.text.slice(0, 120)}</a></li>)}</ul></section>
      {children}
    </div>
  </div>;
}
