import { useState, type MouseEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import type { ColumnDef } from "@tanstack/react-table";
import { Facebook, Globe, Instagram, Linkedin, Music2, Plus, Star, Youtube, type LucideIcon } from "lucide-react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { T, useCopy } from "../../app/copy";
import { Allowed } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import {
  Button,
  DataTable,
  EmailText,
  ErrorText,
  FilterBar,
  FormDrawer,
  FormField,
  LoadingSkeleton,
  PageHeader,
  RecordBubble,
  SearchInput,
} from "../../components/shared";
import { MultiFilter, optionsOf, useFilterSet } from "../../components/filter-row";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { formatPhone } from "../../../shared/phone";
import { formatBusinessDate } from "../../../shared/time";
import {
  MAX_CHANNELS,
  closedLabels,
  closedValues,
  followerSteps,
  formatFollowers,
  handleLabel,
  influencerPlatformLabels,
  influencerPlatformSchema,
  influencerPlatforms,
  profileUrl,
  socialLeadSources,
  type Influencer,
  type InfluencerChannel,
  type InfluencerInput,
  type InfluencerPlatform,
  type SocialLead,
} from "../../../shared/influencers";
import { influencersApi } from "../../services/influencers";
import { centsLabel } from "../inventory/inventory-labels";
import { NewLeadForm } from "../leads/lead-entry";
import { MarketingTabLinks } from "./marketing-tab-links";
import "./influencers.css";

// Marketing › Influencers (FLOW-782): the influencers Marketing works with,
// favorites first, with their channels and followers. A quiet switch shows the
// Social leads view instead (FLOW-783): leads whose source is a social channel,
// still ordinary leads on Sales › Leads. marketing.read sees both; marketing.write
// adds, edits and stars.

export const platformIcons: Record<InfluencerPlatform, LucideIcon> = {
  instagram: Instagram,
  tiktok: Music2,
  facebook: Facebook,
  youtube: Youtube,
  linkedin: Linkedin,
  x: Globe,
  other: Globe,
};

export function PlatformIcon({ platform, size = 14 }: { platform: InfluencerPlatform | null; size?: number }) {
  const Icon = platform ? platformIcons[platform] : Globe;
  return <Icon size={size} aria-hidden />;
}

// A channel as a chip: its icon, the handle and the follower count; a link to
// the profile where the address is known. `largest` makes it bold.
export function ChannelChip({ channel, largest = false, followers = true }: { channel: InfluencerChannel; largest?: boolean; followers?: boolean }) {
  const url = profileUrl(channel.platform, channel.handle, channel.link);
  const className = largest ? "channel-chip channel-chip--largest" : "channel-chip";
  const body = <>
    <PlatformIcon platform={channel.platform} />
    <span>{handleLabel(channel.handle)}</span>
    {followers && channel.followers !== null && <small>{formatFollowers(channel.followers)}</small>}
  </>;
  const title = `${influencerPlatformLabels[channel.platform]}${channel.followers !== null ? ` · ${channel.followers.toLocaleString()} followers` : ""}`;
  return url
    ? <a className={className} href={url} target="_blank" rel="noopener noreferrer" title={title} onClick={(event) => event.stopPropagation()}>{body}</a>
    : <span className={className} title={title}>{body}</span>;
}

export function ChannelChips({ channels, largest }: { channels: InfluencerChannel[]; largest: InfluencerChannel | null }) {
  if (!channels.length) return <span className="muted">—</span>;
  return (
    <ul className="channel-chips" aria-label="Channels">
      {channels.map((channel) => <li key={channel.id}><ChannelChip channel={channel} largest={largest?.id === channel.id} /></li>)}
    </ul>
  );
}

// The favorite star (Art, Q20: a big target). Pressed = a favorite. Inside a
// table row the click stays off the row.
export function FavoriteStar({ influencer, onChanged, large = false }: { influencer: Influencer; onChanged: (next: Influencer) => void; large?: boolean }) {
  const [busy, setBusy] = useState(false);
  const label = influencer.favorite ? `Unstar ${influencer.name}` : `Star ${influencer.name}`;
  const toggle = async (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!influencer.canEdit || busy) return;
    setBusy(true);
    try {
      onChanged(await influencersApi.setFavorite(influencer.id, !influencer.favorite));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className={large ? "influencer-star influencer-star--large" : "influencer-star"} aria-label={label} aria-pressed={influencer.favorite}
      title={influencer.favorite ? "Favorite" : "Not a favorite"} disabled={!influencer.canEdit || busy} onClick={toggle} onKeyDown={(event) => event.stopPropagation()}>
      <Star size={large ? 26 : 24} aria-hidden />
    </button>
  );
}

// The largest channel's follower count in its short form ("12.4k"), right
// aligned in its column; hovering names the channel, "Instagram · 12,400
// followers" (Art, Q21). FLOW-853: no icon or network name in the cell, which
// Handles already shows, so it stays one line.
export function FollowersText({ largest }: { largest: InfluencerChannel | null }) {
  const title = useCopy("marketing.influencers.followers.title", "{platform} · {count} followers", {
    platform: largest ? influencerPlatformLabels[largest.platform] : "",
    count: (largest?.followers ?? 0).toLocaleString("en-US"),
  });
  if (!largest || largest.followers === null) return <span className="muted">—</span>;
  return <span className="followers-text" title={title}>{formatFollowers(largest.followers)}</span>;
}

const marketingEyebrow = <T id="heading-overview.marketing.eyebrow">Marketing</T>;
type View = "influencers" | "social-leads";

export function MarketingInfluencers() {
  const [view, setView] = useState<View>("influencers");
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  const influencers = useResource(["influencers", "list"], () => influencersApi.list());
  const socialLeads = useResource(["marketing", "social-leads"], influencersApi.socialLeads, { enabled: view === "social-leads" });
  const influencersLabel = useCopy("marketing.influencers.view.influencers", "Influencers");
  const socialLeadsLabel = useCopy("marketing.influencers.view.social-leads", "Social leads");
  return (
    <>
      <PageHeader pageKey="marketing.influencers" title={<T id="marketing-area.influencers.title">Influencers</T>} eyebrow={marketingEyebrow}>
        {/* FLOW-853: the tab's note on Marketing › Notes, its designs on Overview. */}
        <LayoutItem id="marketing-tab.links" name="Notes and designs links"><MarketingTabLinks tab="influencers" /></LayoutItem>
        {view === "influencers" ? (
          <Allowed action="marketing.write">
            <LayoutItem id="marketing.influencers.add" name="Add influencer">
              <Button onClick={() => setAdding(true)}><Plus size={16} aria-hidden /><T id="marketing.influencers.add">Add influencer</T></Button>
            </LayoutItem>
          </Allowed>
        ) : (
          <Allowed action="leads.create">
            <LayoutItem id="marketing.influencers.new-social-lead" name="New social lead">
              <Button onClick={() => setAdding(true)}><Plus size={16} aria-hidden /><T id="marketing.influencers.new-social-lead">New social lead</T></Button>
            </LayoutItem>
          </Allowed>
        )}
        {/* FLOW-783: a quiet switch, so the Add button stays the one primary button. */}
        <LayoutItem id="marketing.influencers.view" name="Influencers or Social leads">
          <SegmentedControl quiet label="View" value={view} onChange={setView}
            options={[{ value: "influencers", label: influencersLabel }, { value: "social-leads", label: socialLeadsLabel }]} />
        </LayoutItem>
      </PageHeader>
      <PageGrid pageKey="marketing.influencers">
        <Block id="list" name="List" h={20}>
          {view === "influencers"
            ? <InfluencersTable list={influencers} />
            : <SocialLeadsTable list={socialLeads} />}
        </Block>
      </PageGrid>
      {adding && view === "influencers" && (
        // FLOW-782 AC1: saving opens the new influencer's page.
        <InfluencerForm onClose={() => setAdding(false)} onSaved={(saved) => navigate(`/marketing/influencers/${saved.id}`)} />
      )}
      {adding && view === "social-leads" && (
        <NewLeadForm initialSource="Instagram" onClose={() => setAdding(false)} onCreated={() => socialLeads.reload()} />
      )}
    </>
  );
}

type Loaded<T> = { data: T | undefined; error?: string; loading: boolean; reload: () => void; replace: (value: T) => void };

const hasAtLeast = (influencer: Influencer, step: string) =>
  !step || (influencer.largest?.followers ?? 0) >= Number(step);

function InfluencersTable({ list }: { list: Loaded<Influencer[]> }) {
  const [search, setSearch] = useState("");
  const [platforms, setPlatforms] = useState<string[]>([]);
  const [favorites, setFavorites] = useState(false);
  const [followers, setFollowers] = useState("");
  const [archived, setArchived] = useState(false);
  const filters = useFilterSet({
    search: [search, setSearch, ""],
    platforms: [platforms, setPlatforms, []],
    favorites: [favorites, setFavorites, false],
    followers: [followers, setFollowers, ""],
  });
  const archivedList = useResource(["influencers", "archived"], () => influencersApi.list({ archived: true }), { enabled: archived });
  const searchPlaceholder = useCopy("marketing.influencers.search.placeholder", "Search influencers…");
  const anyFollowers = useCopy("marketing.influencers.followers.any", "Followers");
  const source = archived ? archivedList : list;
  const rows = (source.data ?? []).filter((row) =>
    (!platforms.length || row.channels.some((channel) => platforms.includes(channel.platform))) &&
    (!favorites || row.favorite) &&
    hasAtLeast(row, followers) &&
    (!search.trim() || `${row.name} ${row.niche} ${row.area} ${row.channels.map((channel) => channel.handle).join(" ")}`.toLowerCase().includes(search.trim().toLowerCase())))
    // Favorites first, then by name, as the server sends them; kept after a
    // star changes in place.
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  const replaceRow = (next: Influencer) => source.replace((source.data ?? []).map((row) => (row.id === next.id ? next : row)));
  const columns: ColumnDef<Influencer, unknown>[] = [
    {
      id: "favorite",
      header: "",
      accessorFn: (row) => (row.favorite ? "Favorite" : ""),
      meta: { width: 48, csv: (row) => (row.favorite ? "Yes" : ""), opensRecord: true },
      cell: ({ row }) => <FavoriteStar influencer={row.original} onChanged={replaceRow} />,
    },
    {
      id: "name",
      header: "Name",
      accessorKey: "name",
      cell: ({ row }) => (
        <span className="influencer-name">
          <strong>{row.original.name}</strong>
          {(row.original.niche || row.original.area) && <small>{[row.original.niche, row.original.area].filter(Boolean).join(" · ")}</small>}
        </span>
      ),
    },
    {
      id: "channels",
      header: "Handles",
      accessorFn: (row) => row.channels.map((channel) => `${influencerPlatformLabels[channel.platform]} ${handleLabel(channel.handle)}`).join(", "),
      cell: ({ row }) => <ChannelChips channels={row.original.channels} largest={row.original.largest} />,
    },
    {
      // FLOW-853: sorted by the number, largest first; no count sorts last.
      id: "followers",
      header: "Followers",
      accessorFn: (row) => row.largest?.followers ?? undefined,
      sortUndefined: "last",
      sortDescFirst: true,
      meta: { numeric: true, csv: (row) => row.largest?.followers ?? "" },
      cell: ({ row }) => <FollowersText largest={row.original.largest} />,
    },
    {
      id: "workedWithUs",
      header: "Worked with us",
      accessorFn: (row) => (row.workedWithUs ? "Yes" : "—"),
    },
    { id: "eventCount", header: "Events", accessorKey: "eventCount", meta: { numeric: true } },
    {
      id: "lastEventAt",
      header: "Last event",
      accessorFn: (row) => (row.lastEventAt ? formatBusinessDate(row.lastEventAt) : "—"),
      meta: { csv: (row) => row.lastEventAt ?? "" },
    },
    // Columns left out until an Admin adds them (FLOW-404).
    {
      id: "email",
      header: "Email",
      accessorFn: (row) => row.email ?? "",
      meta: { defaultHidden: true },
      cell: ({ row }) => (row.original.email === null ? <span className="muted"><T id="marketing.influencers.hidden">Hidden for your role.</T></span> : row.original.email ? <EmailText email={row.original.email} /> : "—"),
    },
    {
      id: "phone",
      header: "Phone",
      accessorFn: (row) => (row.phone === null ? "" : formatPhone(row.phone) || "—"),
      meta: { defaultHidden: true },
    },
    {
      id: "totalRevenueCents",
      header: "Total revenue",
      accessorFn: (row) => row.totalRevenueCents ?? 0,
      meta: { defaultHidden: true, numeric: true, csv: (row) => (row.totalRevenueCents === null ? "" : (row.totalRevenueCents / 100).toFixed(2)) },
      cell: ({ row }) => (row.original.totalRevenueCents === null ? <span className="muted">—</span> : centsLabel(row.original.totalRevenueCents)),
    },
    {
      id: "createdAt",
      header: "Added on",
      accessorFn: (row) => formatBusinessDate(row.createdAt),
      meta: { defaultHidden: true, csv: (row) => row.createdAt },
    },
  ];
  return (
    <>
      <FilterBar table="marketing.influencers" state={filters}>
        <SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="marketing.influencers.search.placeholder" />
        <MultiFilter label="Platform" options={optionsOf(influencerPlatformLabels, influencerPlatforms)} value={platforms} onChange={setPlatforms} />
        <LayoutItem id="marketing.influencers.followers" name="Followers">
          <Dropdown aria-label="Followers" variant="filter" value={followers} onValueChange={setFollowers}
            className={followers ? "is-filtering" : undefined}
            options={[{ value: "", label: anyFollowers }, ...followerSteps.map((step) => ({ value: step.value, label: step.label }))]} />
        </LayoutItem>
        <label className="checkbox-filter">
          <RoundCheck checked={favorites} onChange={(event) => setFavorites(event.target.checked)} />
          <T id="marketing.influencers.favorites-only">Favorites only</T>
        </label>
        <label className="checkbox-filter">
          <RoundCheck checked={archived} onChange={(event) => setArchived(event.target.checked)} />
          <T id="marketing.influencers.show-archived">Show archived</T>
        </label>
        <span className="result-count"><T id="marketing.influencers.count" values={{ count: rows.length }}>{"{count} influencers"}</T></span>
      </FilterBar>
      {source.error ? <ErrorText message={source.error} />
        : !source.data ? <LoadingSkeleton />
        : (
          <DataTable search={false} copyKey="marketing.influencers" data={rows} columns={columns}
            rowHref={(row) => `/marketing/influencers/${row.id}`}
            label={<T id="marketing.influencers.label">influencers</T>}
            exportName="influencers"
            empty={{
              title: <T id="marketing.influencers.empty.title">No influencers yet</T>,
              description: <T id="marketing.influencers.empty.description">Add the local influencers Marketing works with, with their handles and follower counts.</T>,
            }} />
        )}
    </>
  );
}

// ---- Social leads (FLOW-783) -----------------------------------------------------

function SocialLeadsTable({ list }: { list: Loaded<SocialLead[]> }) {
  const [search, setSearch] = useState("");
  const [platforms, setPlatforms] = useState<string[]>([]);
  const [salespeople, setSalespeople] = useState<string[]>([]);
  const [closed, setClosed] = useState<string[]>([]);
  const filters = useFilterSet({
    search: [search, setSearch, ""],
    platforms: [platforms, setPlatforms, []],
    salespeople: [salespeople, setSalespeople, []],
    closed: [closed, setClosed, []],
  });
  const searchPlaceholder = useCopy("marketing.social-leads.search.placeholder", "Search social leads…");
  const unassigned = useCopy("marketing.social-leads.unassigned", "Unassigned");
  const all = list.data ?? [];
  const salespersonOptions = [
    { value: "", label: unassigned },
    ...[...new Map(all.filter((row) => row.salesperson).map((row) => [row.salesperson!.id, row.salesperson!.name])).entries()]
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([value, label]) => ({ value, label })),
  ];
  const platformOptions = optionsOf(influencerPlatformLabels, influencerPlatforms.filter((platform) =>
    (socialLeadSources as readonly string[]).some((source) => source.toLowerCase() === platform)));
  const rows = all.filter((row) =>
    (!platforms.length || (row.platform !== null && platforms.includes(row.platform))) &&
    (!salespeople.length || salespeople.includes(row.salesperson?.id ?? "")) &&
    (!closed.length || closed.includes(row.closed)) &&
    (!search.trim() || `${row.handle} ${row.name} ${row.inquiry}`.toLowerCase().includes(search.trim().toLowerCase())));
  const columns: ColumnDef<SocialLead, unknown>[] = [
    {
      id: "handle",
      header: "Handle",
      accessorFn: (row) => handleLabel(row.handle) || row.source,
      // The cell holds the channel link, so it isn't wrapped in the row's link
      // too (one link per handle; the row still opens the lead).
      meta: { opensRecord: true },
      cell: ({ row }) => {
        const lead = row.original;
        const body = <><PlatformIcon platform={lead.platform} /> <span>{lead.handle ? handleLabel(lead.handle) : lead.source}</span></>;
        return (
          <span className="influencer-name">
            {lead.url
              ? <a className="channel-chip" href={lead.url} target="_blank" rel="noopener noreferrer" title={lead.source} onClick={(event) => event.stopPropagation()}>{body}</a>
              : <span className="channel-chip" title={lead.source}>{body}</span>}
            {/* FLOW-783: the saved influencer with this handle. */}
            {lead.influencer && <small><RecordBubble kind="influencer" id={lead.influencer.id} onClick={(event) => event.stopPropagation()}>{lead.influencer.name}</RecordBubble></small>}
          </span>
        );
      },
    },
    { id: "name", header: "Name", accessorKey: "name" },
    {
      id: "phone",
      header: "Phone",
      accessorFn: (row) => (row.phone === null ? "" : formatPhone(row.phone) || "—"),
      cell: ({ row }) => (row.original.phone === null ? <span className="muted"><T id="marketing.influencers.hidden">Hidden for your role.</T></span> : formatPhone(row.original.phone) || "—"),
    },
    {
      id: "email",
      header: "Email",
      accessorFn: (row) => row.email ?? "",
      cell: ({ row }) => (row.original.email === null ? <span className="muted"><T id="marketing.influencers.hidden">Hidden for your role.</T></span> : row.original.email ? <EmailText email={row.original.email} /> : "—"),
    },
    { id: "inquiry", header: "Inquiry", accessorKey: "inquiry", meta: { longText: "cut" } },
    {
      id: "salesperson",
      header: "Salesperson",
      accessorFn: (row) => row.salesperson?.name ?? "",
      cell: ({ row }) => (row.original.salesperson ? <RecordBubble kind="person" id={row.original.salesperson.id} onClick={(event) => event.stopPropagation()}>{row.original.salesperson.name}</RecordBubble> : <span className="muted">—</span>),
    },
    {
      id: "closed",
      header: "Closed",
      accessorFn: (row) => closedLabels[row.closed],
      cell: ({ row }) => <span className={`badge ${row.original.closed === "yes" ? "success" : row.original.closed === "lost" ? "error" : "neutral"}`}>{closedLabels[row.original.closed]}</span>,
    },
    {
      id: "createdAt",
      header: "Created",
      accessorFn: (row) => formatBusinessDate(row.createdAt),
      meta: { csv: (row) => row.createdAt },
    },
  ];
  return (
    <>
      <FilterBar table="marketing.social-leads" state={filters}>
        <SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="marketing.social-leads.search.placeholder" />
        <MultiFilter label="Platform" options={platformOptions} value={platforms} onChange={setPlatforms} />
        <MultiFilter label="Salesperson" options={salespersonOptions} value={salespeople} onChange={setSalespeople} />
        <MultiFilter label="Closed" options={optionsOf(closedLabels, closedValues)} value={closed} onChange={setClosed} />
        <span className="result-count"><T id="marketing.social-leads.count" values={{ count: rows.length }}>{"{count} social leads"}</T></span>
      </FilterBar>
      {list.error ? <ErrorText message={list.error} />
        : !list.data ? <LoadingSkeleton />
        : (
          <DataTable search={false} copyKey="marketing.social-leads" data={rows} columns={columns}
            rowHref={(row) => `/events/${row.id}`}
            label={<T id="marketing.social-leads.label">social leads</T>}
            exportName="social-leads"
            empty={{
              title: <T id="marketing.social-leads.empty.title">No social leads yet</T>,
              description: <T id="marketing.social-leads.empty.description">A lead whose source is Instagram, Facebook, TikTok or LinkedIn shows here and on Sales › Leads.</T>,
            }} />
        )}
    </>
  );
}

// ---- Add / edit form -------------------------------------------------------------

type ChannelRow = { key: string; platform: InfluencerPlatform; handle: string; link: string; followers: number | null; followersReadOn: string | null };
let nextKey = 0;
const newChannel = (platform: InfluencerPlatform = "instagram"): ChannelRow =>
  ({ key: `channel-${nextKey++}`, platform, handle: "", link: "", followers: null, followersReadOn: null });
const needsLink = (platform: InfluencerPlatform) => platform === "other";

export function InfluencerForm({ influencer, onClose, onSaved }: { influencer?: Influencer; onClose: () => void; onSaved: (saved: Influencer) => void }) {
  const [fields, setFields] = useState({
    name: influencer?.name ?? "",
    niche: influencer?.niche ?? "",
    area: influencer?.area ?? "",
    email: influencer?.email ?? "",
    phone: influencer?.phone ?? "",
    photoUrl: influencer?.photoUrl ?? "",
    bio: influencer?.bio ?? "",
    notes: influencer?.notes ?? "",
  });
  const [favorite, setFavorite] = useState(influencer?.favorite ?? false);
  const [workedWithUs, setWorkedWithUs] = useState(influencer?.workedWithUs ?? false);
  const [channels, setChannels] = useState<ChannelRow[]>(
    influencer
      ? influencer.channels.map((channel) => ({ key: channel.id, platform: channel.platform, handle: channel.handle, link: channel.link, followers: channel.followers, followersReadOn: channel.followersReadOn }))
      : [newChannel()],
  );
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const handlePlaceholder = useCopy("influencer-form.handle.placeholder", "@name");
  // Contact details hidden from this viewer (null) are left alone on save.
  const contactsHidden = influencer ? influencer.email === null : false;
  const set = (key: keyof typeof fields) => (value: string) => setFields((current) => ({ ...current, [key]: value }));
  const setChannel = (key: string, change: Partial<ChannelRow>) =>
    setChannels((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));
  const input = (key: keyof typeof fields, type = "text", extra: Record<string, unknown> = {}) => (
    <input type={type} value={fields[key]} onChange={(event) => set(key)(event.target.value)} {...extra} />
  );
  const save = async () => {
    if (!fields.name.trim()) return setError("Enter a name.");
    const kept = channels.filter((row) => row.handle.trim() || row.link.trim());
    if (kept.some((row) => !row.handle.trim())) return setError("Every channel needs a handle.");
    const payload: InfluencerInput = {
      name: fields.name.trim(),
      niche: fields.niche.trim(),
      area: fields.area.trim(),
      photoUrl: fields.photoUrl.trim(),
      bio: fields.bio,
      notes: fields.notes,
      favorite,
      workedWithUs,
      channels: kept.map(({ platform, handle, link, followers, followersReadOn }) => ({ platform, handle: handle.trim(), link: link.trim(), followers, followersReadOn })),
      ...(contactsHidden ? {} : { email: fields.email.trim(), phone: fields.phone.trim() }),
    };
    setSaving(true);
    setError("");
    try {
      onSaved(influencer ? await influencersApi.update(influencer.id, payload) : await influencersApi.create(payload));
      onClose();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <FormDrawer size="lg" onClose={onClose}
      title={influencer ? <T id="influencer-form.edit">Edit influencer</T> : <T id="influencer-form.add">Add influencer</T>}
      description={<T id="influencer-form.description">Their handles and follower counts; the channel with the most followers is shown first.</T>}
      onSubmit={save} error={error} saving={saving}
      saveLabel={<T id="influencer-form.save">Save influencer</T>} cancelLabel={<T id="influencer-form.cancel">Cancel</T>}>
      <div className="form-grid">
        <FormField label={<T id="influencer-form.name">Name *</T>}>{input("name", "text", { autoFocus: true })}</FormField>
        <FormField label={<T id="influencer-form.niche">Niche</T>}>{input("niche")}</FormField>
        <FormField label={<T id="influencer-form.area">Area</T>}>{input("area")}</FormField>
        <FormField label={<T id="influencer-form.photo-url">Photo link</T>}>{input("photoUrl", "url")}</FormField>
        {contactsHidden ? (
          <FormField label={<T id="influencer-form.contact">Contact</T>}><p className="muted"><T id="influencer-form.contact-hidden">Hidden for your role.</T></p></FormField>
        ) : (<>
          <FormField label={<T id="influencer-form.email">Email</T>}>{input("email", "email")}</FormField>
          <FormField label={<T id="influencer-form.phone">Phone</T>}>{input("phone", "tel")}</FormField>
        </>)}
      </div>
      <fieldset className="form-group">
        <legend><T id="influencer-form.channels">Channels</T></legend>
        <div className="channel-rows">
          {channels.map((row, index) => (
            <div className={needsLink(row.platform) ? "channel-row channel-row--link" : "channel-row"} key={row.key} role="group" aria-label={`Channel ${index + 1}`}>
              <FormField label={<T id="influencer-form.platform">Platform</T>}>
                <Dropdown aria-label={`Channel ${index + 1} platform`} value={row.platform}
                  options={influencerPlatforms.map((platform) => ({ value: platform, label: influencerPlatformLabels[platform] }))}
                  onValueChange={(value) => setChannel(row.key, { platform: influencerPlatformSchema.parse(value) })} />
              </FormField>
              <FormField label={<T id="influencer-form.handle">Handle</T>}>
                <input aria-label={`Channel ${index + 1} handle`} placeholder={handlePlaceholder} data-copy-id="influencer-form.handle.placeholder" value={row.handle} onChange={(event) => setChannel(row.key, { handle: event.target.value })} />
              </FormField>
              <FormField label={<T id="influencer-form.followers">Followers</T>}>
                <input aria-label={`Channel ${index + 1} followers`} type="number" min={0} inputMode="numeric" value={row.followers ?? ""}
                  onChange={(event) => setChannel(row.key, { followers: event.target.value === "" ? null : Math.max(0, Math.floor(Number(event.target.value))) })} />
              </FormField>
              <FormField label={<T id="influencer-form.read-on">Read on</T>}>
                <input aria-label={`Channel ${index + 1} read on`} type="date" value={row.followersReadOn ?? ""} onChange={(event) => setChannel(row.key, { followersReadOn: event.target.value || null })} />
              </FormField>
              {needsLink(row.platform) && (
                <FormField label={<T id="influencer-form.link">Profile link</T>}>
                  <input aria-label={`Channel ${index + 1} link`} type="url" value={row.link} onChange={(event) => setChannel(row.key, { link: event.target.value })} />
                </FormField>
              )}
              <Button type="button" variant="ghost" aria-label={`Remove channel ${index + 1}`} onClick={() => setChannels((current) => current.filter((other) => other.key !== row.key))}>
                <T id="influencer-form.remove-channel">Remove</T>
              </Button>
            </div>
          ))}
          {channels.length < MAX_CHANNELS && (
            <Button type="button" variant="outline" onClick={() => setChannels((current) => [...current, newChannel(current.length ? "tiktok" : "instagram")])}>
              <Plus size={14} aria-hidden /><T id="influencer-form.add-channel">Add channel</T>
            </Button>
          )}
        </div>
      </fieldset>
      <FormField label={<T id="influencer-form.bio">Bio</T>}>
        <textarea rows={2} value={fields.bio} onChange={(event) => set("bio")(event.target.value)} />
      </FormField>
      <FormField label={<T id="influencer-form.notes">Notes</T>}>
        <textarea rows={3} value={fields.notes} onChange={(event) => set("notes")(event.target.value)} />
      </FormField>
      <div className="form-grid">
        <label className="checkbox-filter">
          <RoundCheck checked={favorite} onChange={(event) => setFavorite(event.target.checked)} />
          <T id="influencer-form.favorite">Favorite</T>
        </label>
        <label className="checkbox-filter">
          <RoundCheck checked={workedWithUs} onChange={(event) => setWorkedWithUs(event.target.checked)} />
          <T id="influencer-form.worked-with-us">Worked with us</T>
        </label>
      </div>
    </FormDrawer>
  );
}

export function platformOptionLabel(platform: InfluencerPlatform): ReactNode {
  return <><PlatformIcon platform={platform} /> {influencerPlatformLabels[platform]}</>;
}
