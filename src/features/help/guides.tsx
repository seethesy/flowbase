import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import type { JSONContent } from "@tiptap/core";
import { ArrowDown, ArrowUp, Crosshair, GripVertical, Pencil, Play, Plus, Trash2, X } from "lucide-react";
import { T, Plural, useCopy } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { TrailBackLink } from "../../app/navigation-trail";
import { groupPlaces, linkableGroups } from "../../app/navigation";
import { optimisticSetting } from "../../app/optimistic";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, FormField, LoadingSkeleton, NoAccess, PageHeader, Section, UploadField, confirmDialog } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { RichTextEditor } from "../../components/rich-text/RichTextEditor";
import { RichTextView } from "../../components/rich-text/RichTextView";
import { emptyRichText } from "../../components/rich-text/extensions";
import { helpGuidesApi } from "../../services/help-guides";
import { uploadAttachment } from "../../services/attachments";
import { formatBusinessDate } from "../../../shared/time";
import { roleLabelOf, storedRoles } from "../../../shared/access";
import { guideTargetLabel, type Guide, type GuideSummary, type GuideTarget } from "../../../shared/help-guides";
import { clearRestored, peekDraft, peekPicked, startPick, startTour } from "./guide-state";
import "./guides.css";

// Help guides in the app: a guide's page (option A) with Go to and
// Try it out (option B's walkthrough, guide-tour.tsx), and the Admins' Manage
// guides list and guide editor.

export function GuidePage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const guide = useResource(["help-guides", id], () => helpGuidesApi.get(id));
  const data = guide.data;
  const tryIt = (index = 0) => {
    if (!data) return;
    startTour(data, index);
    navigate(data.path);
  };
  return (
    <>
      <TrailBackLink to="/help"><T id="help.guide.back">← Help & Resources</T></TrailBackLink>
      <PageHeader pageKey="help.guide" title={data?.title ?? <T id="help.guide.title">Guide</T>}
        subtitle={data && <span className="guide-meta">
          {data.area} · <Plural id="help.guide.steps" count={data.steps.length} one="{count} step" other="{count} steps" />
          {" · "}<T id="help.guide.updated" values={{ date: formatBusinessDate(data.updatedAt) }}>{"updated {date}"}</T>
          {data.updatedBy && <> <T id="help.guide.updated-by" values={{ name: data.updatedBy }}>{"by {name}"}</T></>}
          {!data.published && <span className="badge guide-draft"><T id="help.guide.draft">Draft</T></span>}
        </span>}>
        {data && can("help.manage") && (
          <Button shortcut="edit-record" variant="outline" asChild>
            <Link to={`/help/guides/${data.id}/edit`}><Pencil size={14} aria-hidden="true" /><T id="help.guide.edit">Edit</T></Link>
          </Button>
        )}
      </PageHeader>
      <PageGrid pageKey="help.guide">
        <Block id="steps" name="Steps" h={20}>
          {guide.errorStatus === 404 ? <NoAccess title={<T id="help.guide.not-found">This guide isn't available to you.</T>} backTo="/help" />
            : guide.error ? <ErrorText message={guide.error} />
            : !data ? <LoadingSkeleton />
            : <Section title={<T id="help.guide.steps-title">Steps</T>}>
              {/* Go to <page> and, to its right, Try it out. */}
              <div className="guide-actions">
                <Button variant="outline" asChild>
                  <Link to={data.path}><T id="help.guide.go-to" values={{ page: data.area }}>{"Go to {page} →"}</T></Link>
                </Button>
                <Button onClick={() => tryIt(0)}><Play size={14} aria-hidden="true" /><T id="help.guide.try-it">Try It Out</T></Button>
              </div>
              <ol className="guide-steps">
                {data.steps.map((step, index) => (
                  <li key={index} className="guide-step">
                    <span className="guide-step-number" aria-hidden="true">{index + 1}</span>
                    <div className="guide-step-body">
                      <div className="guide-step-head">
                        <strong>{step.title}</strong>
                        {step.target && (
                          <button type="button" className="link-button guide-show-me" onClick={() => tryIt(index)}
                            aria-label={`Show Me Step ${index + 1}`}>
                            <T id="help.guide.show-me">Show Me</T>
                          </button>
                        )}
                      </div>
                      <RichTextView doc={step.content} />
                      {step.screenshotUrl && <img className="guide-step-shot" src={step.screenshotUrl} alt={step.title} loading="lazy" />}
                    </div>
                  </li>
                ))}
              </ol>
            </Section>}
        </Block>
      </PageGrid>
    </>
  );
}

const allGuidesKey = ["help-guides", "all"];
// Help › Manage guides (Admins): every guide, drafts too, in Help's order.
export function ManageGuidesPage() {
  const { can } = usePermissions();
  const navigate = useNavigate();
  const guides = useResource(allGuidesKey, () => helpGuidesApi.list(true), { enabled: can("help.manage") });
  const [dragging, setDragging] = useState<string | null>(null);
  const [error, setError] = useState("");
  if (!can("help.manage")) return <NoAccess title={<T id="help.manage.no-access">Only Admins manage guides.</T>} backTo="/help" />;
  const rows = guides.data ?? [];
  const reorder = async (from: number, to: number) => {
    if (from === to || to < 0 || to >= rows.length) return;
    const next = [...rows];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setError("");
    try {
      await optimisticSetting(allGuidesKey, () => next, () => helpGuidesApi.reorder(next.map((row) => row.id)));
    } catch (e) {
      setError((e as Error).message);
      guides.reload();
    }
  };
  const remove = async (row: GuideSummary) => {
    const ok = await confirmDialog({
      title: <T id="help.manage.delete-title" values={{ title: row.title }}>{"Delete “{title}”?"}</T>,
      body: <T id="help.manage.delete-body">It disappears from Help for everyone.</T>,
      confirmLabel: <T id="help.manage.delete-confirm">Delete</T>,
      tone: "danger",
    });
    if (!ok) return;
    try {
      await helpGuidesApi.archive(row.id);
      guides.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <>
      <TrailBackLink to="/help"><T id="help.manage.back">← Help & Resources</T></TrailBackLink>
      <PageHeader pageKey="help.guides" title={<T id="help.manage.title">Manage Guides</T>}
        subtitle={<T id="help.manage.subtitle">The How Do I… list on Help, in this order. Drag to reorder.</T>}>
        <Button onClick={() => navigate("/help/guides/new/edit")}><Plus size={14} aria-hidden="true" /><T id="help.manage.new">New Guide</T></Button>
      </PageHeader>
      <PageGrid pageKey="help.guides">
        <Block id="guides" name="Guides" h={16}>
          <Section title={<T id="help.manage.guides">Guides</T>}>
            <ErrorText message={error || guides.error} />
            {!guides.data ? <LoadingSkeleton /> : !rows.length
              ? <p className="muted"><T id="help.manage.empty">No guides yet. Add the first with New Guide.</T></p>
              : <ul className="guide-manage-list" aria-label="Guides">
                {rows.map((row, index) => (
                  <li key={row.id} draggable
                    className={dragging === row.id ? "dragging" : undefined}
                    onDragStart={() => setDragging(row.id)}
                    onDragOver={(event) => { if (dragging) event.preventDefault(); }}
                    onDrop={() => {
                      const from = rows.findIndex((each) => each.id === dragging);
                      setDragging(null);
                      if (from >= 0) void reorder(from, index);
                    }}
                    onDragEnd={() => setDragging(null)}>
                    <span className="guide-grip" aria-hidden="true"><GripVertical size={14} /></span>
                    <Link className="guide-manage-title" to={`/help/guides/${row.id}/edit`}>{row.title}</Link>
                    <span className="muted">{row.area}</span>
                    {row.published
                      ? <span className="badge success"><T id="help.manage.published">Published</T></span>
                      : <span className="badge guide-draft"><T id="help.manage.draft">Draft</T></span>}
                    <span className="guide-manage-moves">
                      <Button variant="ghost" size="icon" aria-label={`Move ${row.title} Up`} disabled={index === 0} onClick={() => void reorder(index, index - 1)}><ArrowUp size={14} /></Button>
                      <Button variant="ghost" size="icon" aria-label={`Move ${row.title} Down`} disabled={index === rows.length - 1} onClick={() => void reorder(index, index + 1)}><ArrowDown size={14} /></Button>
                      <Button variant="destructive-ghost" size="icon" aria-label={`Delete ${row.title}`} onClick={() => void remove(row)}><Trash2 size={14} /></Button>
                    </span>
                  </li>
                ))}
              </ul>}
          </Section>
        </Block>
      </PageGrid>
    </>
  );
}

type DraftStep = {
  key: string;
  title: string;
  content: JSONContent;
  screenshotId: string | null;
  screenshotUrl: string | null;
  target: GuideTarget | null;
};
type Draft = { title: string; area: string; path: string; roles: string[]; published: boolean; steps: DraftStep[] };
const stepKey = () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Math.random()));
const blankStep = (): DraftStep => ({ key: stepKey(), title: "", content: emptyRichText, screenshotId: null, screenshotUrl: null, target: null });
const draftOf = (guide: Guide | undefined): Draft => guide
  ? { title: guide.title, area: guide.area, path: guide.path, roles: guide.roles, published: guide.published,
    steps: guide.steps.map((step) => ({ ...step, key: stepKey() })) }
  : { title: "", area: "", path: "/leads", roles: [], published: false, steps: [blankStep()] };

// The pages a guide can be about: every page in the navigation, with or without a tab, and the pages
// outside it people reach from the sidebar's foot.
function usePageOptions(current: string) {
  const developer = usePermissions().can("developer.read");
  const profile = useCopy("help.editor.page.profile", "Profile");
  return useMemo(() => {
    const seen = new Set<string>();
    const options = linkableGroups(developer).flatMap((group) => groupPlaces(group).flatMap((tab) => {
      if (seen.has(tab.to)) return [];
      seen.add(tab.to);
      return [{ value: tab.to, label: `${group.name} › ${tab.name}`, text: `${group.name} ${tab.name}` }];
    }));
    if (!seen.has("/profile")) options.push({ value: "/profile", label: profile, text: profile });
    if (current && !options.some((option) => option.value === current)) options.push({ value: current, label: current, text: current });
    return options;
  }, [developer, current, profile]);
}

export function GuideEditorPage() {
  const { id = "" } = useParams();
  return <GuideEditor key={id} id={id} />;
}

function GuideEditor({ id }: { id: string }) {
  const { can } = usePermissions();
  const navigate = useNavigate();
  const creating = id === "new";
  const guide = useResource(["help-guides", id], () => helpGuidesApi.get(id), { enabled: !creating && can("help.manage") });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const everyone = useCopy("help.editor.roles.everyone", "Everyone who can open the page");
  const pageOptions = usePageOptions(draft?.path ?? "");
  // Back from Pick on page: the unsaved guide and the button picked for a step.
  const [restored] = useState(() => ({ draft: peekDraft<Draft>(id), picked: peekPicked(id) }));
  useEffect(() => {
    if (draft || (!creating && !guide.data && !restored.draft)) return;
    const start = restored.draft ?? draftOf(guide.data);
    const picked = restored.picked;
    if (picked && start.steps[picked.stepIndex])
      start.steps = start.steps.map((step, index) => (index === picked.stepIndex ? { ...step, target: picked.target } : step));
    clearRestored();
    setDraft(start);
  }, [creating, draft, guide.data, restored]);

  if (!can("help.manage")) return <NoAccess title={<T id="help.editor.no-access">Only Admins edit guides.</T>} backTo="/help" />;
  if (guide.error) return <ErrorText message={guide.error} />;
  if (!draft) return <LoadingSkeleton />;

  const set = (change: Partial<Draft>) => setDraft({ ...draft, ...change });
  const setStep = (index: number, change: Partial<DraftStep>) =>
    set({ steps: draft.steps.map((step, at) => (at === index ? { ...step, ...change } : step)) });
  const moveStep = (from: number, to: number) => {
    if (to < 0 || to >= draft.steps.length) return;
    const steps = [...draft.steps];
    const [moved] = steps.splice(from, 1);
    steps.splice(to, 0, moved);
    set({ steps });
  };
  const pick = (index: number) => {
    startPick({ guideKey: id, returnTo: `/help/guides/${id}/edit`, stepIndex: index, draft });
    navigate(draft.steps[index].target?.path ?? draft.path);
  };
  const upload = async (index: number, file: File | undefined) => {
    if (!file || creating) return;
    setUploading(draft.steps[index].key);
    setError("");
    try {
      const attachment = await uploadAttachment(file, { recordType: "help_guide", recordId: id });
      setStep(index, { screenshotId: attachment.id, screenshotUrl: attachment.urls.display ?? attachment.urls.thumb ?? null });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(null);
    }
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    const input = {
      title: draft.title, area: draft.area, path: draft.path, roles: draft.roles, published: draft.published,
      steps: draft.steps.map((step) => ({ title: step.title, content: step.content, screenshotId: step.screenshotId, target: step.target })),
    };
    try {
      const saved = creating
        ? await helpGuidesApi.create(input)
        : await helpGuidesApi.update(id, { ...input, version: guide.data!.version });
      guide.replace(saved);
      navigate(creating ? `/help/guides/${saved.id}/edit` : `/help/guides/${saved.id}`, { replace: creating });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const roleOptions = storedRoles().filter((role) => !role.archived).map((role) => ({ value: role.key, label: role.label, text: role.label }));
  return (
    <>
      <TrailBackLink to="/help/guides"><T id="help.editor.back">← Manage Guides</T></TrailBackLink>
      <PageHeader pageKey="help.guide-editor" title={creating ? <T id="help.editor.new-title">New Guide</T> : <T id="help.editor.edit-title">Edit Guide</T>}>
        {!creating && <Button variant="outline" asChild><Link to={`/help/guides/${id}`}><T id="help.editor.preview">Preview</T></Link></Button>}
      </PageHeader>
      <PageGrid pageKey="help.guide-editor">
        <Block id="guide" name="Guide" h={30}>
          <Section title={<T id="help.editor.guide">Guide</T>}>
            <form className="guide-editor" onSubmit={save}>
              <FormField label={<T id="help.editor.title">Title (the Question)</T>}>
                <input required maxLength={200} value={draft.title} onChange={(e) => set({ title: e.target.value })} />
              </FormField>
              <div className="guide-editor-row">
                <FormField label={<T id="help.editor.area">Area</T>}>
                  <input required maxLength={100} value={draft.area} onChange={(e) => set({ area: e.target.value })} />
                </FormField>
                <FormField label={<T id="help.editor.page">Page It's About</T>}>
                  <Dropdown searchable aria-label="Page It's About" value={draft.path} options={pageOptions}
                    onValueChange={(path) => set({ path })} />
                </FormField>
                <FormField label={<T id="help.editor.roles">Who Sees It</T>}>
                  <Dropdown multiple checkboxes aria-label="Who Sees It" value={draft.roles} options={roleOptions}
                    placeholder={everyone} summary={draft.roles.length ? draft.roles.map(roleLabelOf).join(", ") : everyone}
                    onValueChange={(roles) => set({ roles })} />
                </FormField>
              </div>
              <label className="checkbox-filter guide-published">
                <RoundCheck checked={draft.published} onChange={(e) => set({ published: e.target.checked })} />
                <T id="help.editor.published">Published (Shown on Help)</T>
              </label>
              <h3 className="guide-editor-steps-title"><T id="help.editor.steps">Steps</T></h3>
              <ol className="guide-editor-steps">
                {draft.steps.map((step, index) => (
                  <li key={step.key} className="guide-editor-step" aria-label={`Step ${index + 1}`}>
                    <div className="guide-editor-step-head">
                      <span className="guide-step-number" aria-hidden="true">{index + 1}</span>
                      <input className="guide-editor-step-title" required maxLength={200} aria-label={`Step ${index + 1} Title`}
                        value={step.title} onChange={(e) => setStep(index, { title: e.target.value })} />
                      <Button type="button" variant="ghost" size="icon" aria-label={`Move Step ${index + 1} Up`} disabled={index === 0} onClick={() => moveStep(index, index - 1)}><ArrowUp size={14} /></Button>
                      <Button type="button" variant="ghost" size="icon" aria-label={`Move Step ${index + 1} Down`} disabled={index === draft.steps.length - 1} onClick={() => moveStep(index, index + 1)}><ArrowDown size={14} /></Button>
                      <Button type="button" variant="destructive-ghost" size="icon" aria-label={`Delete Step ${index + 1}`} disabled={draft.steps.length === 1}
                        onClick={() => set({ steps: draft.steps.filter((_, at) => at !== index) })}><X size={14} /></Button>
                    </div>
                    <RichTextEditor label={`Step ${index + 1} Text`} value={step.content} onChange={(content) => setStep(index, { content })} />
                    <div className="guide-points-at">
                      {step.target
                        ? <span className="guide-target-pill"><Crosshair size={12} aria-hidden="true" />
                          <T id="help.editor.points-at" values={{ target: guideTargetLabel(step.target.key) }}>{"Points at: {target}"}</T>
                          <button type="button" className="guide-target-clear" aria-label={`Clear Step ${index + 1} Target`} onClick={() => setStep(index, { target: null })}><X size={12} /></button>
                        </span>
                        : <span className="muted"><T id="help.editor.points-at-none">Points at nothing yet</T></span>}
                      <Button type="button" variant="outline" onClick={() => pick(index)}><T id="help.editor.pick">Pick on Page</T></Button>
                    </div>
                    {step.screenshotUrl && (
                      <div className="guide-editor-shot">
                        <img src={step.screenshotUrl} alt={step.title} />
                        <Button type="button" variant="ghost" onClick={() => setStep(index, { screenshotId: null, screenshotUrl: null })}>
                          <T id="help.editor.remove-screenshot">Remove Screenshot</T>
                        </Button>
                      </div>
                    )}
                    {creating
                      ? <p className="muted"><T id="help.editor.save-first">Save the guide first to add screenshots.</T></p>
                      : <UploadField heading={<T id="help.editor.screenshot">Screenshot</T>} label={`Step ${index + 1} Screenshot`}
                        accept="image/png,image/jpeg,image/webp" disabled={uploading !== null}
                        onFiles={(files) => void upload(index, files[0])} />}
                  </li>
                ))}
              </ol>
              <Button type="button" variant="outline" onClick={() => set({ steps: [...draft.steps, blankStep()] })}>
                <Plus size={14} aria-hidden="true" /><T id="help.editor.add-step">Add Step</T>
              </Button>
              <ErrorText message={error} />
              <div className="card-edit-actions">
                <Button type="button" variant="ghost" shortcut="cancel-editing" data-drops="" onClick={() => navigate(creating ? "/help/guides" : `/help/guides/${id}`)}>
                  <T id="help.editor.cancel">Cancel</T>
                </Button>
                <Button shortcut="save" type="submit" disabled={busy || (!creating && !guide.data)}>{busy ? <T id="help.editor.saving">Saving…</T> : <T id="help.editor.save">Save Guide</T>}</Button>
              </div>
            </form>
          </Section>
        </Block>
      </PageGrid>
    </>
  );
}
