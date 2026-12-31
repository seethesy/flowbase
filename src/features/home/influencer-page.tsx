import { useState } from "react";
import { useParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import type { ColumnDef } from "../../components/shared/table-features";
import { CalendarDays, Mail, StickyNote } from "lucide-react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { FilterItem, LayoutItem } from "../../app/live-edit/layout-row";
import { GlanceTiles, RecordPageLayout } from "../../app/live-edit/record-page";
import { TrailBackLink } from "../../app/navigation-trail";
import { Plural, T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { useResource } from "../../app/useResource";
import {
  ConfirmationDialog,
  DataTable,
  EmailText,
  ErrorText,
  InfoItem,
  LoadingSkeleton,
  PageHeader,
  RecordBubble,
  RecordLoadError,
  Section,
} from "../../components/shared";
import { DateFilter, MultiFilter, optionsOf, useFilterSet } from "../../components/filter-row";
import { FilterBar, ListLimit } from "../../components/shared";
import { initials } from "../../components/record-display";
import { formatPhone } from "../../../shared/phone";
import { formatBusinessDate, formatBusinessDateTime } from "../../../shared/time";
import { eventStatusLabels, type EventStatus } from "../../../shared/core-records";
import { followerTotal, formatFollowers, influencerRoleLabels, influencerRoles, lastPostedOn, rolesLabel, type Influencer, type InfluencerActivity, type InfluencerEvent } from "../../../shared/influencers";
import { influencersApi } from "../../services/influencers";
import { EmailDraftCard, emailPermission } from "../common/email-draft";
import { centsLabel } from "../inventory/inventory-labels";
import { EditingMark, PageEditActions, RecordTitleInput, usePageEdit } from "../../components/shared/page-edit";
import { RoundCheck } from "../../components/ui/round-check";
import { influencerChecks, influencerDraftOf, influencerPatchOf, type InfluencerDraft } from "./influencer-draft";
import { ChannelChip, ChannelRows, FavoriteStar } from "./influencers";
import { NotesCard } from "../notes/notes-card";
import "./influencers.css";

// An influencer's page: who they are, their channels, the events
// they were tagged on and what those did, and what was done with
// them (emails drafted here show in Activity). marketing.read opens
// it; marketing.write edits, stars and archives; Email offers the Influencers
// templates. The standard record page ("Influencer" above the name,
// At a glance) with one page-wide Edit in the header for the name, the
// Profile card (niche, area, photo link, bio, channels), the Facts card's
// email, phone and Worked with us. Notes is the Notes card, which saves by
// itself. Events, posts and Activity stay as they are; the star and tagging
// work without Edit.

const activityIcons = { email: Mail, event: CalendarDays, note: StickyNote } as const;

export function InfluencerPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const influencer = useResource(["influencers", id], () => influencersApi.get(id));
  const events = useResource(["influencers", id, "events"], () => influencersApi.events(id));
  const activity = useResource(["influencer-activity", id], () => influencersApi.activity(id));
  const [archiving, setArchiving] = useState(false);
  const [emailing, setEmailing] = useState(false);
  const { can } = usePermissions();
  // marketing.write, on a live influencer (an archived one is restored first).
  const edit = usePageEdit<Influencer, InfluencerDraft>({
    record: influencer.data,
    canEdit: Boolean(influencer.data?.canEdit && !influencer.data.archivedAt),
    draftOf: influencerDraftOf,
    checks: influencerChecks,
    // One PATCH with what changed; nothing changed sends nothing.
    save: async (record, draft) => {
      const patch = influencerPatchOf(record, draft);
      return Object.keys(patch).length ? influencersApi.update(record.id, patch) : record;
    },
    load: influencersApi.get,
    onSaved: (saved) => { influencer.replace(saved); activity.reload(); },
    what: "influencer",
  });
  // The Events table filters by date range and what they did.
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [roles, setRoles] = useState<string[]>([]);
  const filters = useFilterSet({ from: [from, setFrom, ""], to: [to, setTo, ""], roles: [roles, setRoles, []] });
  const shownEvents = (events.data ?? []).filter((event) => {
    const day = event.startsAt.slice(0, 10);
    return (!from || day >= from) && (!to || day <= to) &&
      (!roles.length || event.roles.some((role) => roles.includes(role)));
  });
  const back = <TrailBackLink to="/marketing/influencers"><T id="influencer-page.all">← All Influencers</T></TrailBackLink>;
  if (influencer.error) {
    return <RecordLoadError load={influencer} backTo="/marketing/influencers" trail={back}
      title={<T id="influencer-page.no-access">You can't open this influencer</T>} />;
  }
  const one = influencer.data;
  if (!one) return <LoadingSkeleton />;
  const hidden = <span className="muted"><T id="influencer-page.hidden">Hidden for your role.</T></span>;
  const dash = <span className="muted">—</span>;
  const columns: ColumnDef<InfluencerEvent, unknown>[] = [
    {
      id: "title",
      header: "Event",
      accessorKey: "title",
      meta: { opensRecord: true },
      cell: ({ row }) => <RecordBubble kind="event" id={row.original.eventId} oneLine>{row.original.title}</RecordBubble>,
    },
    {
      id: "startsAt",
      header: "Date",
      accessorFn: (row) => row.startsAt,
      cell: ({ row }) => formatBusinessDate(row.original.startsAt),
      meta: { csv: (row) => row.startsAt },
    },
    {
      id: "status",
      header: "Status",
      accessorFn: (row) => eventStatusLabels[row.status as EventStatus] ?? row.status,
    },
    { id: "roles", header: "Role", accessorFn: (row) => rolesLabel(row.roles) },
    { id: "guestCount", header: "Guests", accessorFn: (row) => row.guestCount ?? "", meta: { numeric: true }, cell: ({ row }) => row.original.guestCount ?? dash },
    // Null for a viewer who may not see this event's financials.
    {
      id: "revenueCents",
      header: "Revenue",
      accessorFn: (row) => row.revenueCents ?? 0,
      meta: { numeric: true, csv: (row) => (row.revenueCents === null ? "" : (row.revenueCents / 100).toFixed(2)) },
      cell: ({ row }) => (row.original.revenueCents === null ? dash : centsLabel(row.original.revenueCents)),
    },
    { id: "postCount", header: "Posts", accessorKey: "postCount", meta: { numeric: true } },
    { id: "views", header: "Views", accessorFn: (row) => row.views ?? 0, meta: { numeric: true, csv: (row) => row.views ?? "" }, cell: ({ row }) => (row.original.views === null ? dash : formatFollowers(row.original.views)) },
    { id: "linkClicks", header: "Link Clicks", accessorFn: (row) => row.linkClicks ?? 0, meta: { numeric: true, csv: (row) => row.linkClicks ?? "" }, cell: ({ row }) => (row.original.linkClicks === null ? dash : row.original.linkClicks.toLocaleString()) },
  ];
  const archivedBadge = one.archivedAt && <span className="badge error"><T id="influencer-page.archived">Archived</T></span>;
  const { draft, set } = edit;
  // At a glance: read from what the page loads; a dash for what isn't known.
  const followers = followerTotal(one.channels);
  const lastPost = events.data ? lastPostedOn(events.data) : null;
  const largestText = one.largest && one.largest.followers !== null ? `${one.largest.followers.toLocaleString()} · ${one.largest.handle ? `@${one.largest.handle}` : ""}` : dash;
  const revenue = one.totalRevenueCents === null ? hidden : centsLabel(one.totalRevenueCents);
  const text = (key: "niche" | "area" | "photoUrl", label: string, type = "text") => draft && (
    <input aria-label={label} type={type} value={draft[key]} maxLength={key === "photoUrl" ? 1000 : 120}
      onChange={(event) => set(key, event.target.value)} {...edit.field(key)} />
  );
  return (
    <>
      {back}
      <div className="record-heading record-page-heading" data-editing={edit.editing || undefined}>
        <PageHeader pageKey="marketing.influencer" eyebrowAside={<EditingMark edit={edit} />}
          title={draft
            ? <RecordTitleInput label="Influencer Name" value={draft.name} onChange={(name) => set("name", name)} {...edit.field("name", true)} />
            : one.name}
          titleAside={<>
            <FavoriteStar large influencer={one} onChanged={influencer.replace} />
            {archivedBadge}
          </>}>
          {/* The record header rule: Edit (Cancel and Save changes while
              editing), then More: Email, and Archive (Restore once archived) last. */}
          <RecordHeaderActions
            edit={edit.canEdit && <LayoutItem id="marketing.influencer.edit" name="Edit"><PageEditActions edit={edit} /></LayoutItem>}
            more={[
              // the Influencers templates, filled with this influencer.
              can(emailPermission({ influencerId: one.id })) && { id: "email", text: "Email", label: <T id="email-draft.open">Email</T>,
                onSelect: () => setEmailing(true) },
              can("marketing.write") && (one.archivedAt
                ? { id: "restore", kind: "restore", text: "Restore", label: <T id="influencer-page.restore">Restore</T>,
                    onSelect: async () => { await influencersApi.setArchived(one.id, false); influencer.reload(); } }
                : { id: "archive", kind: "destructive", text: "Archive", label: <T id="influencer-page.archive">Archive</T>,
                    onSelect: () => setArchiving(true) }),
            ]}
            moreExtra={emailing && <EmailDraftCard target={{ influencerId: one.id }} onClose={() => setEmailing(false)} />}
          />
        </PageHeader>
      </div>
      <ErrorText message={edit.error} />
      <RecordPageLayout pageKey="marketing.influencer">
      <PageGrid pageKey="marketing.influencer"
        columns={{ above: ["at-a-glance"], columns: [["profile", "events", "notes"], ["facts", "activity"]], weights: [2, 1] }}>
        <Block id="at-a-glance" name="At a Glance" h={4}>
          <GlanceTiles tiles={[
            { key: "niche", label: <T id="influencer-page.glance.niche">Niche</T>, value: one.niche || dash },
            { key: "area", label: <T id="influencer-page.glance.area">Area</T>, value: one.area || dash },
            { key: "followers", label: <T id="influencer-page.glance.followers">Followers</T>,
              value: followers.total === null ? dash : <span title={followers.total.toLocaleString("en-US")}>{formatFollowers(followers.total)}</span>,
              subline: followers.counted > 0 && <Plural id="influencer-page.glance.channels" count={followers.counted} one="across {count} channel" other="across {count} channels" /> },
            { key: "events", label: <T id="influencer-page.glance.events">Events</T>, value: one.eventCount },
            { key: "lastPost", label: <T id="influencer-page.glance.last-post">Last Post</T>, value: lastPost ? formatBusinessDate(lastPost) : dash },
          ]} />
        </Block>
        <Block id="profile" name="Profile" h={6}>
          <Section title={<T id="influencer-page.profile">Profile</T>}>
            {draft ? (
              <>
                <div className="info-grid">
                  <InfoItem label={<T id="influencer-form.niche">Niche</T>} editing input={text("niche", "Niche")}>{one.niche || dash}</InfoItem>
                  <InfoItem label={<T id="influencer-form.area">Area</T>} editing input={text("area", "Area")}>{one.area || dash}</InfoItem>
                  <InfoItem wide label={<T id="influencer-form.photo-url">Photo Link</T>} editing input={text("photoUrl", "Photo Link", "url")}>{one.photoUrl || dash}</InfoItem>
                  <InfoItem wide label={<T id="influencer-form.bio">Bio</T>} editing
                    input={<textarea aria-label="Bio" rows={3} maxLength={2000} value={draft.bio} onChange={(event) => set("bio", event.target.value)} {...edit.field("bio")} />}>
                    {one.bio || dash}
                  </InfoItem>
                </div>
                <div className="influencer-channels-edit" role="group" aria-label="Channels">
                  <small className="field-label"><T id="influencer-form.channels">Channels</T></small>
                  <ChannelRows channels={draft.channels} field={edit.field} onChange={(channels) => set("channels", channels)} />
                </div>
              </>
            ) : (
              <div className="influencer-profile">
                {one.photoUrl
                  ? <img className="influencer-photo" src={one.photoUrl} alt="" />
                  : <span className="influencer-photo--placeholder" aria-hidden>{initials(one.name)}</span>}
                <div className="influencer-profile__body">
                  {(one.niche || one.area) && <p className="influencer-profile__meta">{[one.niche, one.area].filter(Boolean).join(" · ")}</p>}
                  {one.channels.length ? (
                    <ul className="channel-chips" aria-label="Channels">
                      {one.channels.map((channel) => <li key={channel.id}><ChannelChip channel={channel} largest={one.largest?.id === channel.id} /></li>)}
                    </ul>
                  ) : <p className="muted"><T id="influencer-page.no-channels">No channels yet.</T></p>}
                  {one.bio && <p>{one.bio}</p>}
                </div>
              </div>
            )}
          </Section>
        </Block>
        <Block id="facts" name="Facts" h={10}>
          <Section title={<T id="influencer-page.facts">Facts</T>}>
            {draft ? (
              <div className="info-grid">
                {/* Hidden from this viewer: shown as the note, not editable. */}
                <InfoItem wide label={<T id="influencer-page.email">Email</T>} editing
                  input={draft.email === null ? undefined : (
                    <input aria-label="Email" type="email" maxLength={254} value={draft.email} onChange={(event) => set("email", event.target.value)} {...edit.field("email")} />
                  )}>
                  {hidden}
                </InfoItem>
                <InfoItem wide label={<T id="influencer-page.phone">Phone</T>} editing
                  input={draft.phone === null ? undefined : (
                    <input aria-label="Phone" type="tel" maxLength={40} value={draft.phone} onChange={(event) => set("phone", event.target.value)} {...edit.field("phone")} />
                  )}>
                  {hidden}
                </InfoItem>
                {/* Tagged on an event, they have worked with us whatever the box says. */}
                <InfoItem wide label={<T id="influencer-page.worked-with-us">Worked With Us</T>} editing
                  input={one.eventCount > 0 ? undefined : (
                    <span className="info-item-inputs">
                      <RoundCheck aria-label="Worked With Us" checked={draft.workedWithUs} onChange={(event) => set("workedWithUs", event.target.checked)} />
                    </span>
                  )}>
                  <T id="influencer-page.yes">Yes</T>
                </InfoItem>
                <InfoItem wide label={<T id="influencer-page.followers">Followers</T>} editing>{largestText}</InfoItem>
                <InfoItem label={<T id="influencer-page.events-count">Events</T>} editing>{one.eventCount}</InfoItem>
                <InfoItem label={<T id="influencer-page.total-revenue">Total Revenue</T>} editing>{revenue}</InfoItem>
                <InfoItem label={<T id="influencer-page.added">Added on</T>} editing>{formatBusinessDate(one.createdAt)}</InfoItem>
              </div>
            ) : (<>
              <small><T id="influencer-page.email">Email</T></small>
              <p>{one.email === null ? hidden : one.email ? <EmailText email={one.email} /> : dash}</p>
              <small><T id="influencer-page.phone">Phone</T></small>
              <p>{one.phone === null ? hidden : formatPhone(one.phone) || dash}</p>
              <small><T id="influencer-page.followers">Followers</T></small>
              <p>{largestText}</p>
              <small><T id="influencer-page.worked-with-us">Worked With Us</T></small>
              <p>{one.workedWithUs ? <T id="influencer-page.yes">Yes</T> : <T id="influencer-page.not-yet">Not yet</T>}</p>
              <small><T id="influencer-page.events-count">Events</T></small>
              <p>{one.eventCount}{one.lastEventAt && <span className="muted"> · <T id="influencer-page.last">last</T> {formatBusinessDate(one.lastEventAt)}</span>}</p>
              <small><T id="influencer-page.total-revenue">Total Revenue</T></small>
              <p>{revenue}</p>
              <small><T id="influencer-page.added">Added on</T></small>
              <p>{formatBusinessDate(one.createdAt)}</p>
            </>)}
          </Section>
        </Block>
        <Block id="notes" name="Notes" h={8}><NotesCard place={{ kind: "influencer", key: one.id }} /></Block>
        <Block id="events" name="Events" h={12}>
          <Section title={<T id="influencer-page.events">Events</T>}>
            {events.error ? <ErrorText message={events.error} />
              : !events.data ? <LoadingSkeleton compact />
              : (
                <>
                <FilterBar table="marketing.influencer.events" state={filters}>
                  <FilterItem id="from" name="From">
                    <DateFilter label={<T id="influencer-page.events.from">From</T>} aria-label="Events From" value={from} max={to || undefined}
                      onChange={(e) => setFrom(e.target.value)} />
                  </FilterItem>
                  <FilterItem id="to" name="To">
                    <DateFilter label={<T id="influencer-page.events.to">To</T>} aria-label="Events to" value={to} min={from || undefined}
                      onChange={(e) => setTo(e.target.value)} />
                  </FilterItem>
                  <FilterItem id="roles" name="What They Did">
                    <MultiFilter label="What They Did" options={optionsOf(influencerRoleLabels, influencerRoles)} value={roles} onChange={setRoles} />
                  </FilterItem>
                </FilterBar>
                <DataTable allRows search={false} copyKey="marketing.influencer.events" data={shownEvents} columns={columns}
                  rowHref={(row) => `/events/${row.eventId}`}
                  label={<T id="influencer-page.events-label">events</T>} labelOne={<T id="influencer-page.events-label-one">event</T>}
                  tip={<T id="influencer-page.no-events.description">Tag them on an event page's Influencers card. If the card is not there, switch it on under More › Cards.</T>}
                  empty={{ title: <T id="influencer-page.no-events.title">Not tagged on an event yet.</T>, icon: CalendarDays }} />
                </>
              )}
          </Section>
        </Block>
        <Block id="activity" name="Activity" h={8}>
          <Section title={<T id="influencer-page.activity">Activity</T>}>
            {activity.error ? <ErrorText message={activity.error} />
              : !activity.data ? <LoadingSkeleton compact />
              : !activity.data.rows.length ? <p className="muted"><T id="influencer-page.no-activity">Nothing yet. Emails drafted from here and event tags show up here.</T></p>
              : <ActivityList entries={activity.data.rows} />}
            <ListLimit more={activity.data?.more}><T id="influencer-page.activity-limit">Only the 200 newest entries are listed.</T></ListLimit>
          </Section>
        </Block>
      </PageGrid>
      </RecordPageLayout>
      <ConfirmationDialog open={archiving} onClose={() => setArchiving(false)}
        title={<T id="influencer-page.archive-title">Archive this influencer?</T>}
        onConfirm={async () => {
          await influencersApi.setArchived(one.id, true);
          setArchiving(false);
          navigate("/marketing/influencers");
        }}>
        <T id="influencer-page.archive-body" values={{ name: one.name }}>{"{name} leaves the Influencers list. Their event tags stay, and Show Archived brings them back."}</T>
      </ConfirmationDialog>
    </>
  );
}

function ActivityList({ entries }: { entries: InfluencerActivity[] }) {
  return (
    <ul className="influencer-activity" aria-label="Activity">
      {entries.map((entry) => {
        const Icon = activityIcons[entry.kind];
        return (
          <li key={entry.id}>
            <Icon size={14} aria-hidden />
            <span>{entry.summary}</span>
            <small>{formatBusinessDateTime(entry.at)}{entry.actorName && ` · ${entry.actorName}`}</small>
          </li>
        );
      })}
    </ul>
  );
}
