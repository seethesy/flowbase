import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useNavigate } from "../../app/use-navigate";
import { Copy, FilePlus2, LayoutTemplate, Plus, Upload } from "lucide-react";
import { formatCents } from "../../../shared/proposal-pricing";
import { checkProposalFiles, proposalPath, proposalStarts, type ProposalCopyChoice, type ProposalStart } from "../../../shared/proposals";
import { T, useCopy } from "../../app/copy";
import { useTrailState } from "../../app/navigation-trail";
import { useDebounced } from "../../app/paging";
import { useResource } from "../../app/useResource";
import { AddField, Button, created, ErrorText, FormDrawer, LoadingSkeleton, RequiredStatus, UploadDropZone, useRequiredFields } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { proposalsApi, uploadProposalImport } from "../../services/proposals";
import { useUploadError } from "../common/upload-error";
import "./create-proposal.css";

// The Create Proposal dialog, for any page that shows a lead's proposals: how the
// proposal starts (from scratch, a template, a copy, a file), its title, and what
// that start needs. It takes the lead's id and the title to begin with; the
// proposal it makes opens on its own page.

type From = ProposalStart["from"];

const icons = { scratch: FilePlus2, template: LayoutTemplate, copy: Copy, import: Upload };
const names: Record<From, ReactNode> = {
  scratch: <T id="create-proposal.scratch">From Scratch</T>,
  template: <T id="create-proposal.template">From a Template</T>,
  copy: <T id="create-proposal.copy">Copy of a Proposal</T>,
  import: <T id="create-proposal.import">Import a File</T>,
};
const hints: Record<From, ReactNode> = {
  scratch: <T id="create-proposal.scratch-hint">An empty proposal with this lead's details filled in.</T>,
  template: <T id="create-proposal.template-hint">Start from one of the company's proposal templates.</T>,
  copy: <T id="create-proposal.copy-hint">A copy of another proposal, with this lead's details.</T>,
  import: <T id="create-proposal.import-hint">Upload a PDF or Word proposal made outside the app.</T>,
};

// Its button: a card's main action, or quieter (outline) in a page's At a glance.
export function CreateProposalButton({ onClick, variant }: { onClick: () => void; variant?: "outline" }) {
  return (
    <Button variant={variant} onClick={onClick}>
      <Plus size={14} aria-hidden />
      <T id="lead-detail.proposal.create">Create Proposal</T>
    </Button>
  );
}

export function CreateProposalDialog({ leadId, title: startingTitle, onClose }: { leadId: string; title: string; onClose: () => void }) {
  const navigate = useNavigate();
  const trailState = useTrailState();
  const uploadError = useUploadError();
  const [from, setFrom] = useState<From>("scratch");
  const [title, setTitle] = useState(startingTitle);
  const [error, setError] = useState("");

  const templates = useResource(["proposal-template-choices"], () => proposalsApi.templates());
  const [pickedTemplate, setTemplate] = useState<string | null>(null);
  const templateId = pickedTemplate ?? templates.data?.[0]?.id ?? "";

  const own = useResource(["proposal-copy-choices", leadId], () => proposalsApi.copyChoices(leadId));
  const [picked, setPicked] = useState<ProposalCopyChoice | null>(null);
  const sourceId = picked?.id ?? own.data?.lead.find((choice) => !choice.refusal)?.id ?? "";

  const [file, setFile] = useState<File | null>(null);
  // The file already in storage: trying again after a failure makes the
  // proposal of it, never a second one.
  const uploaded = useRef<{ file: File; importId: string } | null>(null);

  // Why a start can't be used, shown on its card.
  const refusals: Partial<Record<From, ReactNode>> = {
    ...(templates.data?.length === 0 && { template: <T id="create-proposal.no-template">No proposal template is set up yet. An Admin adds them in Company Settings.</T> }),
    ...(own.data?.any === false && { copy: <T id="create-proposal.nothing-to-copy">There is no proposal to copy yet.</T> }),
  };

  const required = useRequiredFields<"title" | "template" | "source" | "file">({
    title: Boolean(title.trim()),
    template: from !== "template" || Boolean(templateId),
    source: from !== "copy" || Boolean(sourceId),
    file: from !== "import" || Boolean(file),
  });

  const pick = (next: From) => { setFrom(next); setError(""); };
  const start = async (): Promise<ProposalStart> => {
    if (from === "template") return { from, templateId };
    if (from === "copy") return { from, proposalId: sourceId };
    if (from === "scratch") return { from };
    if (uploaded.current?.file !== file) uploaded.current = { file: file!, importId: await uploadProposalImport(leadId, file!) };
    return { from, importId: uploaded.current!.importId };
  };
  const save = async () => {
    if (!required.attempt()) return;
    const problem = from === "import" && file ? checkProposalFiles([file]) : undefined;
    if (problem) return setError(problem);
    setError("");
    try {
      const name = title.trim();
      const { id, retired } = await proposalsApi.create({ leadId, title: name, start: await start() });
      return created({
        lead: <T id="create-proposal.created">Proposal created</T>,
        name,
        id,
        done: () => { onClose(); navigate(proposalPath(id), { state: { ...trailState(), retired } }); },
      });
    } catch (cause) {
      setError(uploadError(cause));
    }
  };

  return (
    <FormDrawer
      add
      onClose={onClose}
      title={<T id="create-proposal.title">Create Proposal</T>}
      usage="proposal.create"
      onSubmit={save}
      error={error}
      footerNote={<RequiredStatus missing={required.missing.length} tried={required.tried} />}
      saveLabel={<T id="create-proposal.save">Create Proposal</T>}
      cancelLabel={<T id="create-proposal.cancel">Cancel</T>}
      className="create-proposal"
    >
      <StartChoices value={from} refusals={refusals} onPick={pick} />
      <AddField label={<T id="create-proposal.proposal-title">Title</T>} htmlFor="create-proposal-title" required errorId="create-proposal-title-error"
        error={required.shows("title") ? <T id="create-proposal.title-missing">Give the proposal a title.</T> : undefined}>
        <input id="create-proposal-title" aria-required="true" value={title} maxLength={200}
          aria-invalid={required.shows("title") || undefined} aria-describedby={required.shows("title") ? "create-proposal-title-error" : undefined}
          onChange={(event) => setTitle(event.target.value)} />
      </AddField>
      {from === "template" && (
        <AddField label={<T id="create-proposal.which-template">Template</T>} htmlFor="create-proposal-template" required
          error={required.shows("template") ? <T id="create-proposal.template-missing">Choose a template.</T> : undefined}>
          {templates.error ? <ErrorText message={templates.error} /> : !templates.data ? <LoadingSkeleton /> : (
            <Dropdown id="create-proposal-template" aria-label="Template" value={templateId} onChange={(event) => setTemplate(event.target.value)}
              options={templates.data.map((template) => ({ value: template.id, label: template.name }))} />
          )}
        </AddField>
      )}
      {from === "copy" && (
        <AddField label={<T id="create-proposal.copy-from">Copy From</T>} required
          error={required.shows("source") ? <T id="create-proposal.source-missing">Choose the proposal to copy.</T> : undefined}>
          {own.error ? <ErrorText message={own.error} /> : !own.data ? <LoadingSkeleton />
            : <CopyFrom leadId={leadId} own={own.data.lead} picked={picked} value={sourceId} onPick={setPicked} />}
        </AddField>
      )}
      {from === "import" && (
        <AddField label={<T id="create-proposal.file">File</T>} required
          error={required.shows("file") ? <T id="create-proposal.file-missing">Choose a PDF or Word file.</T> : undefined}>
          <UploadDropZone label="Proposal File" accept=".docx,.pdf" files={file ? [file] : []} onFiles={([chosen]) => { if (chosen) setFile(chosen); setError(""); }}
            prompt={<T id="create-proposal.drop">Drop a PDF or Word file here, or choose a file</T>} />
        </AddField>
      )}
    </FormDrawer>
  );
}

// The four starts as cards, one picked. A radio group: arrow keys move between
// the ones that can be used, and one that can't says why in place of its line.
// The dialog opens on the picked one.
function StartChoices({ value, refusals, onPick }: { value: From; refusals: Partial<Record<From, ReactNode>>; onPick: (from: From) => void }) {
  const label = useCopy("create-proposal.how", "How to Start");
  const open = proposalStarts.filter((from) => !refusals[from]);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = open[(open.indexOf(value) + step + open.length) % open.length];
    onPick(next);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-start="${next}"]`)?.focus();
  };
  return (
    <div className="start-choices" role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {proposalStarts.map((from) => {
        const Icon = icons[from];
        return (
          <button key={from} type="button" role="radio" className="start-choice" data-start={from} aria-checked={value === from}
            tabIndex={value === from ? 0 : -1} autoFocus={value === from} disabled={Boolean(refusals[from])} onClick={() => onPick(from)}>
            <Icon size={18} aria-hidden />
            <strong>{names[from]}</strong>
            <small>{refusals[from] ?? hints[from]}</small>
          </button>
        );
      })}
    </div>
  );
}

// The lead's own proposals, then a search of every other one the person can open.
function CopyFrom({ leadId, own, picked, value, onPick }: {
  leadId: string;
  own: ProposalCopyChoice[];
  picked: ProposalCopyChoice | null;
  value: string;
  onPick: (choice: ProposalCopyChoice) => void;
}) {
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const found = useResource(["proposal-copy-choices", leadId, term], () => proposalsApi.copyChoices(leadId, term), { enabled: Boolean(term), keepPrevious: true });
  const placeholder = useCopy("create-proposal.search", "Search every proposal by title, client or event");
  const results = term ? found.data?.found : undefined;
  // One picked from an earlier search stays in sight.
  const shown = [...own, ...(picked && ![...own, ...(results ?? [])].some((choice) => choice.id === picked.id) ? [picked] : [])];
  const others = (choice: ProposalCopyChoice) => [...new Set([choice.client, choice.lead.name])].filter(Boolean).join(" · ");
  const row = (choice: ProposalCopyChoice, where: ReactNode) => (
    <li key={choice.id}>
      <label className="copy-choice">
        <input type="radio" name="copy-from" aria-label={choice.title} value={choice.id} checked={value === choice.id} disabled={Boolean(choice.refusal)} onChange={() => onPick(choice)} />
        <span>
          <strong>{choice.title}</strong>
          <small>
            {where}{" · "}
            {choice.refusal === "file" ? <T id="create-proposal.is-file">An uploaded file, which can't be copied</T>
              : choice.refusal === "empty" ? <T id="create-proposal.is-empty">No version to copy yet</T>
                : choice.totalCents === null ? <T id="create-proposal.no-total">No total yet</T> : formatCents(choice.totalCents)}
          </small>
        </span>
      </label>
    </li>
  );
  return (
    <div>
      {shown.length > 0 && (
        <ul className="copy-choices" aria-label="Proposals to Copy">
          {shown.map((choice) => row(choice, choice.lead.id === leadId ? <T id="create-proposal.this-lead">This lead</T> : others(choice)))}
        </ul>
      )}
      <input type="search" value={search} aria-label={placeholder} placeholder={placeholder} onChange={(event) => setSearch(event.target.value)} />
      <ErrorText message={term ? found.error : ""} />
      {results && results.length > 0 && (
        <ul className="copy-choices" aria-label="Proposals Found">
          {results.map((choice) => row(choice, others(choice)))}
        </ul>
      )}
      {results?.length === 0 && !found.loading && <p className="muted"><T id="create-proposal.none-found">No proposal matches.</T></p>}
    </div>
  );
}
