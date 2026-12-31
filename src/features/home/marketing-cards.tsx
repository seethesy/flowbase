import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Facebook, Flame, Globe, Instagram, Linkedin, type LucideIcon, Music2, Palette, PartyPopper, Pencil, Plus, Share2, Ticket } from "lucide-react";
import { T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { LoadMore, useWholeList } from "../../app/paging";
import { queryClient } from "../../app/queryClient";
import { useInView } from "../../app/use-in-view";
import { useResource } from "../../app/useResource";
import { FormPlaceholder, Button, EmptyState, ErrorText, FormField, LoadingSkeleton, Section } from "../../components/shared";
import { Dialog, confirmDialog } from "../../components/shared/dialog";
import { Dropdown } from "../../components/ui/Dropdown";
import { marketingApi } from "../../services/marketing";
import { eventsApi } from "../../services/core";
import { EventPicker } from "../events/event-picker";
import { setNavHidden, type NavHidden } from "../../../shared/nav-visibility";
import type { FlowEvent } from "../../../shared/core-records";
import { useDesignPicture } from "./design-pictures";
import {
  MAX_CUSTOM_CHANNELS,
  MAX_PREVIEW_LENGTH,
  PREVIEW_SIZE,
  canvaDesignInputSchema,
  canvaDesignPatchSchema,
  designTabNames,
  designTabSchema,
  designTabs,
  isCanvaLink,
  isHttpsLink,
  savedLinkCount,
  socialChannels,
  type CanvaDesign,
  type CustomChannel,
  type DesignTab,
  type SocialChannelKey,
  type SocialLinks,
  type SocialLinksInput,
} from "../../../shared/marketing";
import "./marketing-cards.css";

// ---- Socials -------------------------------------------------------

const channelIcons: Record<SocialChannelKey, LucideIcon> = {
  instagram: Instagram,
  facebook: Facebook,
  tiktok: Music2,
  linkedin: Linkedin,
  partiful: PartyPopper,
  eventbrite: Ticket,
  fever: Flame,
};

const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

// One button per channel that opens its page in a new tab: the seven built-in
// channels in order, then the ones people added (generic icon). A channel
// with no link shows greyed with "Add link" to marketing.write and is left out
// for everyone else. `compact` is the small row on Marketing › Overview.
export function SocialButtons({ compact = false }: { compact?: boolean }) {
  const { can } = usePermissions();
  const writer = can("marketing.write");
  const socials = useResource(["marketing", "socials"], marketingApi.socials);
  const [editing, setEditing] = useState(false);
  if (socials.error) return <ErrorText message={socials.error} />;
  if (!socials.data) return <LoadingSkeleton />;
  const links = socials.data;
  const buttons: ReactNode[] = [
    ...socialChannels.map(({ key, name }) => {
      const Icon = channelIcons[key];
      const url = links.links[key];
      if (url) return <ChannelLink key={key} name={name} url={url} icon={<Icon aria-hidden size={18} />} />;
      if (!writer || compact) return null;
      return (
        <button key={key} type="button" className="social-button social-button--empty" onClick={() => setEditing(true)}
          aria-label={`${name}: Add Link`}>
          <Icon aria-hidden size={18} />
          <span>{name}</span>
          <small><T id="marketing-socials.add-link">Add Link</T></small>
        </button>
      );
    }),
    ...links.custom.map((channel) => (
      <ChannelLink key={channel.id} name={channel.name} url={channel.url} icon={<Globe aria-hidden size={18} />} />
    )),
  ].filter(Boolean);
  const list = (
    <div className={compact ? "social-buttons social-buttons--compact" : "social-buttons"} role="list" aria-label="Social Channels">
      {buttons.map((button, index) => <div role="listitem" key={index}>{button}</div>)}
    </div>
  );
  const editButton = writer && (
    <Button variant="outline" onClick={() => setEditing(true)}>
      <Pencil aria-hidden size={16} /> <T id="marketing-socials.edit-links">Edit Links</T>
    </Button>
  );
  const dialog = editing && (
    <EditSocialLinks links={links} onClose={() => setEditing(false)}
      onSaved={(saved) => {
        if (saved.navHidden) setNavHidden(saved.navHidden as NavHidden);
        socials.replace(saved);
        setEditing(false);
      }} />
  );
  if (compact)
    return savedLinkCount(links) ? <div className="social-row">{list}{dialog}</div> : null;
  return (
    <Section title={<T id="marketing-socials.title">Social Channels</T>} action={editButton}>
      {buttons.length ? list : (
        <EmptyState icon={Share2} title={<T id="marketing-socials.empty">No social links yet</T>} />
      )}
      {dialog}
    </Section>
  );
}

function ChannelLink({ name, url, icon }: { name: string; url: string; icon: ReactNode }) {
  return (
    <a className="social-button" href={url} target="_blank" rel="noopener noreferrer">
      {icon}
      <span>{name}</span>
    </a>
  );
}

// Edit links: a centered card with one box per channel, then the channels
// people added (name and link, with Remove) and Add channel.
function EditSocialLinks({ links, onClose, onSaved }: { links: SocialLinks; onClose: () => void; onSaved: (saved: SocialLinks) => void }) {
  const [draft, setDraft] = useState<SocialLinksInput>({ links: { ...links.links }, custom: links.custom.map((channel) => ({ ...channel })) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const linkPlaceholder = useCopy("marketing-socials.link.placeholder", "https://…");
  const namePlaceholder = useCopy("marketing-socials.custom-name.placeholder", "Channel name");
  const bad = [
    ...socialChannels.filter(({ key }) => draft.links[key] && !isHttpsLink(draft.links[key].trim())).map(({ name }) => name),
    ...draft.custom.filter((channel) => !isHttpsLink(channel.url.trim())).map((channel) => channel.name || "Added channel"),
  ];
  const setCustom = (id: string, patch: Partial<CustomChannel>) =>
    setDraft((current) => ({ ...current, custom: current.custom.map((channel) => (channel.id === id ? { ...channel, ...patch } : channel)) }));
  const save = async () => {
    if (bad.length) return setError(`Links must start with https://. Check: ${bad.join(", ")}.`);
    setBusy(true);
    setError("");
    try {
      onSaved(await marketingApi.saveSocials(draft));
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} size="md" title={<T id="marketing-socials.edit.title">Edit Social Links</T>}
      description={<T id="marketing-socials.edit.description">Paste each channel's page address. Links must start with https://.</T>}
      actions={<>
        <Button variant="outline" onClick={onClose}><T id="marketing-socials.edit.cancel">Cancel</T></Button>
        <Button shortcut="save" onClick={() => void save()} disabled={busy}><T id="marketing-socials.edit.save">Save Links</T></Button>
      </>}>
      <div className="social-links-form">
        {socialChannels.map(({ key, name }) => (
          <FormField key={key} label={name}>
            <input type="url" inputMode="url" aria-label={`${name} Link`} placeholder={linkPlaceholder} maxLength={1000}
              value={draft.links[key]} onChange={(event) => setDraft((current) => ({ ...current, links: { ...current.links, [key]: event.target.value } }))} />
          </FormField>
        ))}
        {draft.custom.map((channel, index) => (
          <div className="social-links-form__custom" key={channel.id}>
            <input aria-label={`Added Channel ${index + 1} Name`} placeholder={namePlaceholder} maxLength={60} value={channel.name}
              onChange={(event) => setCustom(channel.id, { name: event.target.value })} />
            <input type="url" inputMode="url" aria-label={`Added Channel ${index + 1} Link`} placeholder={linkPlaceholder} maxLength={1000}
              value={channel.url} onChange={(event) => setCustom(channel.id, { url: event.target.value })} />
            <Button variant="destructive-outline" onClick={() => setDraft((current) => ({ ...current, custom: current.custom.filter((each) => each.id !== channel.id) }))}>
              <T id="marketing-socials.custom.remove">Remove</T>
            </Button>
          </div>
        ))}
        {draft.custom.length < MAX_CUSTOM_CHANNELS && (
          <Button variant="ghost" onClick={() => setDraft((current) => ({ ...current, custom: [...current.custom, { id: crypto.randomUUID(), name: "", url: "" }] }))}>
            <Plus aria-hidden size={16} /> <T id="marketing-socials.custom.add">Add Channel</T>
          </Button>
        )}
        <ErrorText message={error} />
      </div>
    </Dialog>
  );
}

// ---- Canva designs -------------------------------------------------

// Scales the picked picture to fit PREVIEW_SIZE and re-encodes it, so only a
// small JPEG (or PNG, when that's smaller) is stored with the design.
async function resizePreview(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, PREVIEW_SIZE / image.width, PREVIEW_SIZE / image.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const encoded of [canvas.toDataURL("image/jpeg", 0.82), canvas.toDataURL("image/png"), canvas.toDataURL("image/jpeg", 0.6)])
      if (encoded.length <= MAX_PREVIEW_LENGTH) return encoded;
    throw new Error("This preview is too detailed to store. Try a smaller picture.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

// One event's designs; the event page asks only when the viewer has
// marketing.read (`enabled`).
export function useCanvaDesigns(filter: { eventId: string }, enabled = true) {
  return useResource(["marketing", "designs", "event", filter.eventId], () => marketingApi.eventDesigns(filter.eventId), { enabled });
}

// How many designs each tab has: Overview's chips and each tab header's
// "Designs (n)" link.
export function useDesignCounts(enabled = true) {
  return useResource(["marketing", "designs", "counts"], marketingApi.designCounts, { enabled });
}
// A saved design shows wherever designs are listed or counted.
const refreshDesigns = () => queryClient.invalidateQueries({ queryKey: ["marketing", "designs"] });

// The designs as preview tiles with the title under each; a tile opens its
// Canva link in a new tab. marketing.write adds, edits and removes them. On an
// event's page (`eventId`): that event's designs. On Marketing › Overview,
// the one place a tab's designs show: every design, or those of the chip
// chosen; one chip per tab that has designs (?designs=<tab>, a tab header's link),
// each tile labelled with its tab, and Add design starting on the chosen tab.
export function CanvaDesignsCard({ eventId }: { eventId?: string }) {
  return eventId ? <EventDesigns eventId={eventId} /> : <AllDesigns />;
}

function EventDesigns({ eventId }: { eventId: string }) {
  const { can } = usePermissions();
  const writer = can("marketing.write");
  const designs = useCanvaDesigns({ eventId });
  const [open, setOpen] = useState<CanvaDesign | "new" | null>(null);
  // Nothing to show and nothing to add: the card stays out of the way.
  if (!writer && designs.data && !designs.data.length) return null;
  return (
    <Section title={<T id="canva-designs.title">Canva Designs</T>}
      action={writer && <Button variant="outline" onClick={() => setOpen("new")}><Plus aria-hidden size={16} /> <T id="canva-designs.add">Add Design</T></Button>}>
      {designs.error ? <ErrorText message={designs.error} />
        : !designs.data ? <LoadingSkeleton />
        : !designs.data.length ? <EmptyState icon={Palette} title={<T id="canva-designs.empty">No Canva designs yet</T>} />
        : <DesignTiles designs={designs.data} onEdit={writer ? setOpen : undefined} />}
      {open && (
        <DesignDialog design={open === "new" ? null : open} tab="events" eventId={eventId}
          onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void refreshDesigns(); }} />
      )}
    </Section>
  );
}

function AllDesigns() {
  const { can } = usePermissions();
  const writer = can("marketing.write");
  const counts = useDesignCounts();
  const [params, setParams] = useSearchParams();
  const asked = designTabSchema.safeParse(params.get("designs"));
  const chosen = asked.success ? asked.data : null;
  const [open, setOpen] = useState<CanvaDesign | "new" | null>(null);
  const chipsLabel = useCopy("canva-designs.chips", "Designs By Tab");
  const { total, tabs } = counts.data ?? {};
  const choose = (tab: DesignTab | null) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (tab) next.set("designs", tab);
    else next.delete("designs");
    return next;
  }, { replace: true });
  if (!writer && total === 0) return null;
  return (
    <Section title={<T id="canva-designs.title">Canva Designs</T>}
      action={writer && <Button variant="outline" onClick={() => setOpen("new")}><Plus aria-hidden size={16} /> <T id="canva-designs.add">Add Design</T></Button>}>
      {counts.error ? <ErrorText message={counts.error} />
        : total === 0 ? <EmptyState icon={Palette} title={<T id="canva-designs.empty">No Canva designs yet</T>} />
        : (
          <>
            {/* All, then each tab with designs in the tabs' order (and the chosen one). */}
            {tabs && (
              <div className="canva-designs__chips" role="group" aria-label={chipsLabel}>
                <button type="button" className="pill canva-designs__chip" aria-pressed={!chosen} onClick={() => choose(null)}>
                  <T id="canva-designs.chip.all">All</T>
                </button>
                {designTabs.filter((tab) => tab === chosen || tabs[tab]).map((tab) => (
                  <button key={tab} type="button" className="pill canva-designs__chip" aria-pressed={chosen === tab} onClick={() => choose(tab)}>
                    {designTabNames[tab]}
                  </button>
                ))}
              </div>
            )}
            <TabDesigns key={chosen ?? "all"} tab={chosen} count={chosen ? tabs?.[chosen] : total} onEdit={writer ? setOpen : undefined} />
          </>
        )}
      {open && (
        <DesignDialog design={open === "new" ? null : open} tab={chosen ?? "overview"} eventId={null}
          onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void refreshDesigns(); }} />
      )}
    </Section>
  );
}

// The designs of the chosen chip, or every one, loaded whole in portions. `count`:
// how many there are, once known. A list with none while there are some is about to
// load again, so it doesn't say there are none.
function TabDesigns({ tab, count, onEdit }: { tab: DesignTab | null; count: number | undefined; onEdit?: (design: CanvaDesign) => void }) {
  const list = useWholeList(["marketing", "designs", "tab", tab ?? "all"], (cursor) => marketingApi.designs(tab, cursor));
  if (list.error && !list.data?.length) return <ErrorText message={list.error} />;
  if (count === undefined || !list.data || (count > 0 && !list.data.length)) return <LoadingSkeleton />;
  if (!list.data.length) return <EmptyState icon={Palette} title={<T id="canva-designs.empty">No Canva designs yet</T>} />;
  return (
    <>
      <ErrorText message={list.error} />
      <DesignTiles designs={list.data} onEdit={onEdit} withTab />
      <LoadMore list={list} />
    </>
  );
}

// The tiles; on Overview (`withTab`) each names its event and its tab.
function DesignTiles({ designs, onEdit, withTab = false }: { designs: CanvaDesign[]; onEdit?: (design: CanvaDesign) => void; withTab?: boolean }) {
  return (
    <ul className="canva-designs" aria-label="Canva Designs">
      {designs.map((design) => <DesignTile key={design.id} design={design} onEdit={onEdit} withTab={withTab} />)}
    </ul>
  );
}

// One tile asks for its picture once it is in or near view.
function DesignTile({ design, onEdit, withTab }: { design: CanvaDesign; onEdit?: (design: CanvaDesign) => void; withTab: boolean }) {
  const [ref, seen] = useInView<HTMLLIElement>();
  const picture = useDesignPicture(design, seen);
  return (
    <li ref={ref} className="canva-design">
      <a href={design.url} target="_blank" rel="noopener noreferrer" className="canva-design__link">
        {picture ? <img src={picture} alt="" className="canva-design__preview" /> : <DesignIcon />}
        <span className="canva-design__title">{design.title}</span>
      </a>
      {withTab && <small className="canva-design__tab">{designTabNames[design.tab]}</small>}
      {withTab && design.eventTitle && <small className="canva-design__event">{design.eventTitle}</small>}
      {onEdit && (
        <Button variant="ghost" size="icon" aria-label={`Edit ${design.title}`} onClick={() => onEdit(design)}>
          <Pencil aria-hidden size={14} />
        </Button>
      )}
    </li>
  );
}

// The Canva icon where a design has no picture, or none yet.
const DesignIcon = () => <span className="canva-design__placeholder" aria-hidden><Palette size={32} /></span>;

// Add design / Edit design: title, Canva link, tab, event and preview, in a
// centered card. Edit also removes the design.
function DesignDialog({ design, tab, eventId, onClose, onSaved }: {
  design: CanvaDesign | null;
  tab: DesignTab;
  eventId: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState(design?.title ?? "");
  const [url, setUrl] = useState(design?.url ?? "");
  const [designTab, setDesignTab] = useState<DesignTab>(design?.tab ?? tab);
  const startEvent = design?.eventId ?? eventId;
  const loaded = useResource(["events", "one", startEvent ?? "none"], () => eventsApi.get(startEvent!), { enabled: Boolean(startEvent) });
  const [event, setEvent] = useState<FlowEvent | null | undefined>(undefined);
  const chosenEvent = event === undefined ? (loaded.data ?? null) : event;
  // Undefined until it is chosen or removed here: the design's own then shows, and
  // stays as it is on Save.
  const [preview, setPreview] = useState<string | null>();
  const saved = useDesignPicture(design);
  const hasPreview = preview === undefined ? Boolean(design?.hasPreview) : preview !== null;
  const shown = preview ?? saved;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const titlePlaceholder = useCopy("canva-designs.form.title.placeholder", "For example, Movie night poster");
  const save = async () => {
    if (!title.trim()) return setError("Give the design a title.");
    if (!isCanvaLink(url.trim())) return setError("Use a Canva link: https://www.canva.com/… or https://canva.link/….");
    // An event and a picture that weren't touched are left out, which keeps them.
    const change = {
      title, url, tab: designTab,
      ...(event !== undefined && { eventId: event?.id ?? null }),
      ...(preview !== undefined && { preview }),
    };
    const patch = canvaDesignPatchSchema.safeParse(change);
    if (!patch.success) return setError(patch.error.issues[0]?.message ?? "Check the design.");
    setBusy(true);
    setError("");
    try {
      if (design) await marketingApi.updateDesign(design.id, patch.data);
      else await marketingApi.createDesign(canvaDesignInputSchema.parse({ eventId: startEvent, ...change }));
      onSaved();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!design) return;
    const sure = await confirmDialog({
      title: <T id="canva-designs.remove.title">Remove this design?</T>,
      body: <T id="canva-designs.remove.body">{"It leaves {crmName} only; the design stays in Canva."}</T>,
      confirmLabel: <T id="canva-designs.remove.confirm">Remove</T>,
      tone: "danger",
    });
    if (!sure) return;
    setBusy(true);
    try {
      await marketingApi.removeDesign(design.id);
      onSaved();
    } catch (cause) {
      setError(errorText(cause));
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} size="md"
      title={design ? <T id="canva-designs.form.edit-title">Edit Design</T> : <T id="canva-designs.form.add-title">Add Design</T>}
      actions={<>
        {design && <Button variant="destructive-outline" onClick={() => void remove()} disabled={busy}><T id="canva-designs.form.remove">Remove</T></Button>}
        <Button variant="outline" onClick={onClose}><T id="canva-designs.form.cancel">Cancel</T></Button>
        <Button shortcut="save" onClick={() => void save()} disabled={busy}><T id="canva-designs.form.save">Save Design</T></Button>
      </>}>
      <div className="canva-design-form">
        <FormField label={<T id="canva-designs.form.title">Title *</T>}>
          <input aria-label="Title" placeholder={titlePlaceholder} maxLength={200} value={title} onChange={(change) => setTitle(change.target.value)} />
        </FormField>
        <FormField label={<T id="canva-designs.form.link">Canva Link *</T>}
          hint={<T id="canva-designs.form.link-hint">Copy it from Share in Canva: https://www.canva.com/… or https://canva.link/…</T>}>
          <input type="url" inputMode="url" aria-label="Canva Link" maxLength={1000} value={url} onChange={(change) => setUrl(change.target.value)} />
        </FormField>
        <FormField label={<T id="canva-designs.form.tab">Tab</T>}>
          <Dropdown aria-label="Tab" value={designTab} onValueChange={(value) => setDesignTab(value as DesignTab)}
            options={designTabs.map((key) => ({ value: key, label: designTabNames[key], text: designTabNames[key] }))} />
        </FormField>
        {startEvent && loaded.loading ? <FormPlaceholder labels={[<T key="event" id="events.event-picker.event-optional">Event</T>]} /> : <EventPicker optional value={chosenEvent} onChange={setEvent} />}
        <FormField label={<T id="canva-designs.form.preview">Preview Picture</T>}
          hint={<T id="canva-designs.form.preview-hint">Optional. Without one, the tile shows the Canva icon.</T>}>
          <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Preview Picture"
            onChange={(change) => {
              const file = change.target.files?.[0];
              if (file) resizePreview(file).then(setPreview, (cause) => setError(errorText(cause)));
            }} />
        </FormField>
        {hasPreview && (
          <div className="canva-design-form__preview">
            {shown ? <img src={shown} alt="" /> : <DesignIcon />}
            <Button variant="ghost" onClick={() => setPreview(null)}><T id="canva-designs.form.remove-preview">Remove Preview</T></Button>
          </div>
        )}
        <ErrorText message={error} />
      </div>
    </Dialog>
  );
}
