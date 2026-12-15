import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import type { ColumnDef } from "@tanstack/react-table";
import { CalendarDays, Mail, Pencil, StickyNote } from "lucide-react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { TrailBackLink } from "../../app/navigation-trail";
import { T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { useResource } from "../../app/useResource";
import {
  Button,
  ConfirmationDialog,
  DataTable,
  EmailText,
  ErrorText,
  LoadingSkeleton,
  PageHeader,
  RecordBubble,
  RecordLoadError,
  Section,
} from "../../components/shared";
import { DateFilter, MultiFilter, optionsOf, useFilterSet } from "../../components/filter-row";
import { FilterBar } from "../../components/shared";
import { initials } from "../../components/record-display";
import { formatPhone } from "../../../shared/phone";
import { formatBusinessDate, formatBusinessDateTime } from "../../../shared/time";
import { eventStatusLabels, type EventStatus } from "../../../shared/core-records";
import { formatFollowers, influencerRoleLabels, influencerRoles, rolesLabel, type InfluencerActivity, type InfluencerEvent } from "../../../shared/influencers";
import { influencersApi } from "../../services/influencers";
import { EmailDraftCard, emailPermission } from "../common/email-draft";
import { centsLabel } from "../inventory/inventory-labels";
import { ChannelChip, FavoriteStar, InfluencerForm } from "./influencers";
import "./influencers.css";

// An influencer's page (FLOW-782): who they are, their channels, the events
// they were tagged on and what those did (FLOW-784), and what was done with
// them (FLOW-809: emails drafted here show in Activity). marketing.read opens
// it; marketing.write edits, stars and archives; Email offers the Influencers
// templates.

const activityIcons = { email: Mail, event: CalendarDays, note: StickyNote } as const;

export function InfluencerPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const influencer = useResource(["influencers", id], () => influencersApi.get(id));
  const events = useResource(["influencers", id, "events"], () => influencersApi.events(id));
  const activity = useResource(["influencer-activity", id], () => influencersApi.activity(id));
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [emailing, setEmailing] = useState(false);
  const { can } = usePermissions();
  // FLOW-784 AC4: the Events table filters by date range and what they did.
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [roles, setRoles] = useState<string[]>([]);
  const filters = useFilterSet({ from: [from, setFrom, ""], to: [to, setTo, ""], roles: [roles, setRoles, []] });
  const shownEvents = (events.data ?? []).filter((event) => {
    const day = event.startsAt.slice(0, 10);
    return (!from || day >= from) && (!to || day <= to) &&
      (!roles.length || event.roles.some((role) => roles.includes(role)));
  });
  const back = <TrailBackLink to="/marketing/influencers"><T id="influencer-page.all">← All influencers</T></TrailBackLink>;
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
    { id: "linkClicks", header: "Link clicks", accessorFn: (row) => row.linkClicks ?? 0, meta: { numeric: true, csv: (row) => row.linkClicks ?? "" }, cell: ({ row }) => (row.original.linkClicks === null ? dash : row.original.linkClicks.toLocaleString()) },
  ];
  const archivedBadge = one.archivedAt && <span className="badge error"><T id="influencer-page.archived">Archived</T></span>;
  return (
    <>
      {back}
      <div className="record-heading record-page-heading">
        <PageHeader pageKey="marketing.influencer" title={one.name}
          eyebrow={<T id="influencer-page.eyebrow">Marketing · Influencer</T>}
          titleAside={<>
            <FavoriteStar large influencer={one} onChanged={influencer.replace} />
            {archivedBadge}
          </>}>
          {/* The record header rule: Edit (its dialog until page-wide Edit),
              then More: Email, and Archive (Restore once archived) last. */}
          <RecordHeaderActions
            edit={one.canEdit && !one.archivedAt && (
              <Button variant="outline" onClick={() => setEditing(true)}><Pencil size={14} aria-hidden /><T id="influencer-page.edit">Edit</T></Button>
            )}
            more={[
              // FLOW-809: the Influencers templates, filled with this influencer.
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
      <PageGrid pageKey="marketing.influencer"
        columns={{ above: ["profile"], columns: [["events", "notes"], ["facts", "activity"]], weights: [2, 1] }}>
        <Block id="profile" name="Profile" h={6}>
          <Section title={<T id="influencer-page.profile">Profile</T>}>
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
          </Section>
        </Block>
        <Block id="facts" name="Facts" h={10}>
          <Section title={<T id="influencer-page.facts">Facts</T>}>
            <small><T id="influencer-page.email">Email</T></small>
            <p>{one.email === null ? hidden : one.email ? <EmailText email={one.email} /> : dash}</p>
            <small><T id="influencer-page.phone">Phone</T></small>
            <p>{one.phone === null ? hidden : formatPhone(one.phone) || dash}</p>
            <small><T id="influencer-page.followers">Followers</T></small>
            <p>{one.largest && one.largest.followers !== null ? `${one.largest.followers.toLocaleString()} · ${one.largest.handle ? `@${one.largest.handle}` : ""}` : dash}</p>
            <small><T id="influencer-page.worked-with-us">Worked with us</T></small>
            <p>{one.workedWithUs ? <T id="influencer-page.yes">Yes</T> : <T id="influencer-page.not-yet">Not yet</T>}</p>
            <small><T id="influencer-page.events-count">Events</T></small>
            <p>{one.eventCount}{one.lastEventAt && <span className="muted"> · <T id="influencer-page.last">last</T> {formatBusinessDate(one.lastEventAt)}</span>}</p>
            <small><T id="influencer-page.total-revenue">Total revenue</T></small>
            <p>{one.totalRevenueCents === null ? hidden : centsLabel(one.totalRevenueCents)}</p>
            <small><T id="influencer-page.added">Added on</T></small>
            <p>{formatBusinessDate(one.createdAt)}</p>
          </Section>
        </Block>
        <Block id="notes" name="Notes" h={6}>
          <Section title={<T id="influencer-page.notes">Notes</T>}>
            <p className="influencer-text">{one.notes || dash}</p>
          </Section>
        </Block>
        <Block id="events" name="Events" h={12}>
          <Section title={<T id="influencer-page.events">Events</T>}>
            {events.error ? <ErrorText message={events.error} />
              : !events.data ? <LoadingSkeleton compact />
              : (
                <>
                <FilterBar table="marketing.influencer.events" state={filters}>
                  <DateFilter label={<T id="influencer-page.events.from">From</T>} aria-label="Events from" value={from} max={to || undefined}
                    onChange={(e) => setFrom(e.target.value)} />
                  <DateFilter label={<T id="influencer-page.events.to">To</T>} aria-label="Events to" value={to} min={from || undefined}
                    onChange={(e) => setTo(e.target.value)} />
                  <MultiFilter label="What they did" options={optionsOf(influencerRoleLabels, influencerRoles)} value={roles} onChange={setRoles} />
                </FilterBar>
                <DataTable allRows search={false} copyKey="marketing.influencer.events" data={shownEvents} columns={columns}
                  rowHref={(row) => `/events/${row.eventId}`}
                  label={<T id="influencer-page.events-label">events</T>}
                  empty={{
                    title: <T id="influencer-page.no-events.title">Not tagged on an event yet</T>,
                    description: <T id="influencer-page.no-events.description">Tag them on an event page's Influencers card. If the card is not there, switch it on under More › Cards.</T>,
                  }} />
                </>
              )}
          </Section>
        </Block>
        <Block id="activity" name="Activity" h={8}>
          <Section title={<T id="influencer-page.activity">Activity</T>}>
            {activity.error ? <ErrorText message={activity.error} />
              : !activity.data ? <LoadingSkeleton compact />
              : !activity.data.length ? <p className="muted"><T id="influencer-page.no-activity">Nothing yet. Emails drafted from here and event tags show up here.</T></p>
              : <ActivityList entries={activity.data} />}
          </Section>
        </Block>
      </PageGrid>
      {editing && <InfluencerForm influencer={one} onClose={() => setEditing(false)} onSaved={(saved) => { influencer.replace(saved); activity.reload(); }} />}
      <ConfirmationDialog open={archiving} onClose={() => setArchiving(false)}
        title={<T id="influencer-page.archive-title">Archive this influencer?</T>}
        onConfirm={async () => {
          await influencersApi.setArchived(one.id, true);
          setArchiving(false);
          navigate("/marketing/influencers");
        }}>
        <T id="influencer-page.archive-body" values={{ name: one.name }}>{"{name} leaves the Influencers list. Their event tags stay, and Show archived brings them back."}</T>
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
