import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { Check, MapPin, Phone } from "lucide-react";
import { beoDetails, momentNow, type BeoDetails as Details, type DetailCard, type DetailKind, type DetailMoment, type DetailPullList } from "../../../../shared/beo-details";
import { formatPhone } from "../../../../shared/phone";
import type { RenderInput } from "../../../../shared/proposal-model";
import type { StructuredDocument } from "../../../../shared/structured-document";
import { T } from "../../../app/copy";
import { CARD_ATTRIBUTE, CARD_OPENED_EVENT } from "../../../app/live-edit/carousel/card-track";
import { CardCarousel } from "../../../app/live-edit/carousel/card-carousel";
import { Button, ErrorText } from "../../../components/shared";
import { JumpLinks, JumpTarget } from "../../../components/shared/jump-links";
import { RoundCheck } from "../../../components/ui/round-check";
import { GuestRestrictionsBlock } from "../../common/guest-restrictions";
import { DetailRows } from "./detail-rows";
import { callLink, directionsLink } from "./phone-links";
import type { PullChecks } from "./pull-checks";
import "./beo-details.css";

// A BEO on a phone: a card for each section of its document, one at a time, with a
// row of buttons to go to one. What the cards say comes from the document the pages
// are drawn from (shared/beo-details.ts).

const names: Partial<Record<DetailKind, ReactNode>> = {
  summary: <T id="beo-details.summary">Summary</T>,
  schedule: <T id="beo-details.schedule">Schedule</T>,
  food: <T id="beo-details.food">Food</T>,
  drinks: <T id="beo-details.drinks">Drinks</T>,
  staff: <T id="beo-details.staff">Staff</T>,
  pull_lists: <T id="beo-details.pull-list">Pull List</T>,
  setup: <T id="beo-details.setup">Setup</T>,
  photos: <T id="beo-details.photos">Photos</T>,
};
const anchorOf = (card: DetailCard) => `beo-details-${card.id}`;

export function BeoDetails({ input, checks }: { input: RenderInput; checks: PullChecks }) {
  const details = useMemo(() => beoDetails(input), [input]);
  const now = useMomentNow(details.schedule, input.document);
  const { cards } = details;
  const body = (card: DetailCard): ReactNode => {
    switch (card.kind) {
      case "summary": return <><DetailRows rows={card.rows} /><People people={details.people} /></>;
      case "schedule": return <><Schedule details={details} now={now} /><DetailRows rows={card.rows} /></>;
      default: return <>{card.restrictions && <GuestRestrictionsBlock value={card.restrictions} />}<DetailRows rows={card.rows} /></>;
    }
  };
  return (
    <div className="beo-details">
      <JumpLinks copyId="beo-details.sections" links={cards.map((card) => ({ id: anchorOf(card), label: names[card.kind] ?? card.name }))} />
      <div className="page-cards">
        <CardCarousel pageKey="beo.details" place={1} places={1} cards={cards.map((card) => ({
          id: card.id, name: card.name,
          node: (
            <JumpTarget id={anchorOf(card)}>
              {card.kind === "pull_lists" ? <PullLists card={card} lists={details.pullLists} checks={checks} /> : (
                <section className="panel" aria-label={card.name} data-beo-section={card.kind}>
                  <CardTitle name={card.name} end={card.servings && <T id="beo-details.servings">Servings</T>} />
                  {body(card)}
                </section>
              )}
            </JumpTarget>
          ),
        }))} />
      </div>
    </div>
  );
}

const CardTitle = ({ name, end }: { name: string; end?: ReactNode }) => (
  <div className="beo-details__title"><h2>{name}</h2>{end && <span className="beo-row__end is-quiet">{end}</span>}</div>
);

// --- The people -------------------------------------------------------------------

function People({ people: { venue, client, captain } }: { people: Details["people"] }) {
  const call = (phone: string, who: string) => phone && (
    <Button variant="outline" asChild><a href={callLink(phone)} aria-label={`Call ${who}`}><Phone size={16} aria-hidden /><T id="beo-details.call">Call</T></a></Button>
  );
  return (
    <div className="beo-people">
      {venue && (
        <Person label={<T id="beo-details.venue">Venue</T>} name={venue.name || venue.address} lines={venue.name ? [venue.address] : []}
          action={<Button variant="outline" asChild>
            <a href={directionsLink(venue.address || venue.name)} target="_blank" rel="noreferrer" aria-label={`Directions to ${venue.name || venue.address}`}><MapPin size={16} aria-hidden /><T id="beo-details.directions">Directions</T></a>
          </Button>} />
      )}
      {client && (
        <Person label={<T id="beo-details.client">Client</T>} name={client.name || client.contact} lines={[client.name ? client.contact : "", client.phone && formatPhone(client.phone)]}
          action={call(client.phone, client.contact || client.name)}>
          {client.email && <a className="text-link" href={`mailto:${client.email}`}>{client.email}</a>}
        </Person>
      )}
      {captain && <Person label={<T id="beo-details.captain">Captain</T>} name={captain.name} lines={[captain.phone && formatPhone(captain.phone)]} action={call(captain.phone, captain.name)} />}
    </div>
  );
}
function Person({ label, name, lines, action, children }: { label: ReactNode; name: string; lines: string[]; action: ReactNode; children?: ReactNode }) {
  return (
    <div className="beo-person">
      <div>
        <span className="is-quiet">{label}</span>
        <strong>{name}</strong>
        {lines.filter(Boolean).map((line) => <span key={line} className="is-quiet">{line}</span>)}
        {children}
      </div>
      {action}
    </div>
  );
}

// --- The schedule ------------------------------------------------------------------

// The entry of now moves on by itself.
const LOOK_AGAIN = 30_000;
function useMomentNow(schedule: readonly DetailMoment[], document: StructuredDocument): string | null {
  const [time, setTime] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setTime(new Date()), LOOK_AGAIN);
    return () => window.clearInterval(timer);
  }, []);
  return useMemo(() => momentNow(schedule, document, time), [schedule, document, time]);
}

function Schedule({ details: { schedule, eventDay }, now }: { details: Details; now: string | null }) {
  const list = useRef<HTMLOListElement>(null);
  // The card opens on the entry of now, where that one is out of sight.
  useEffect(() => {
    if (!now) return;
    const opened = (event: Event) => {
      if (list.current?.closest(`[${CARD_ATTRIBUTE}]`)?.getAttribute(CARD_ATTRIBUTE) !== (event as CustomEvent).detail) return;
      requestAnimationFrame(() => {
        const row = list.current?.querySelector('[aria-current="time"]');
        const card = row?.closest(".panel");
        if (!row || !card) return;
        const [at, top] = [row.getBoundingClientRect(), card.getBoundingClientRect().top];
        // A button of the row above brings the card's top under itself.
        const under = window.innerHeight / 4;
        if (at.top < under / 2 || at.bottom > window.innerHeight || at.bottom - top > window.innerHeight - under) row.scrollIntoView({ block: "center" });
      });
    };
    document.addEventListener(CARD_OPENED_EVENT, opened);
    return () => document.removeEventListener(CARD_OPENED_EVENT, opened);
  }, [now]);
  const dayOf = (moment: DetailMoment | undefined) => (moment ? moment.day || eventDay : "");
  return (
    <ol className="beo-schedule" ref={list}>
      {schedule.map((moment, index) => {
        const current = now !== null && moment.from === now;
        const day = dayOf(moment);
        return (
          <li key={moment.id} className={clsx("beo-moment", now !== null && moment.from !== null && moment.from < now && "is-past")} aria-current={current ? "time" : undefined}>
            {day && day !== dayOf(schedule[index - 1]) && <h3>{day}</h3>}
            <span className="beo-row__time">{moment.time}</span>
            <span className="beo-row__body">
              <strong>{moment.what}{moment.marked && <span className="beo-moment__key" title="Key Moment"><span className="sr-only"> <T id="beo-details.key-moment">Key Moment</T></span></span>}</strong>
              {moment.until && <span className="beo-row__under is-quiet"><T id="beo-details.until" values={{ time: moment.until }}>{"until {time}"}</T></span>}
              {moment.under.map((line, at) => <span key={at} className="beo-row__under is-quiet">{line}</span>)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

// --- The pull lists -----------------------------------------------------------------

function PullLists({ card, lists, checks }: { card: DetailCard; lists: readonly DetailPullList[]; checks: PullChecks }) {
  const several = lists.length > 1;
  return (
    <div className="beo-pull-lists" data-beo-section="pull_lists">
      {several && <h2 className="sr-only">{card.name}</h2>}
      <ErrorText message={checks.error} />
      {lists.map((each, index) => <PullListPanel key={index} name={several ? each.name : card.name} list={each} checks={checks} />)}
      {(card.rows.length > 0 || !lists.length) && (
        <section className="panel" aria-label={card.name}>
          {!lists.length && <CardTitle name={card.name} />}
          <DetailRows rows={card.rows} />
        </section>
      )}
    </div>
  );
}
function PullListPanel({ name, list, checks }: { name: string; list: DetailPullList; checks: PullChecks }) {
  const lines = list.sections.flatMap((section) => section.lines);
  const done = lines.filter((line) => checks.stateOf(line).pulled).length;
  return (
    <section className="panel" aria-label={name}>
      <CardTitle name={name} end={<T id="beo-details.pulled-count" values={{ done, total: lines.length }}>{"{done} of {total}"}</T>} />
      {list.sections.filter((section) => section.lines.length > 0 || section.name).map((section, index) => (
        <div key={index}>
          {section.name && <div className="beo-group"><h3>{section.name}</h3></div>}
          <ul className="beo-rows">
            {section.lines.map((line, at) => {
              const { pulled, loaded } = checks.stateOf(line);
              const toggle = checks.toggleOf(list.list, line);
              const row = (
                <>
                  <span className="beo-row__body">
                    <strong>{line.name}</strong>
                    {line.place && <span className="beo-row__under is-quiet">{line.place}</span>}
                    {loaded && <span className="beo-row__tags"><span className="status-pill status-pill--neutral"><T id="beo-details.loaded">Loaded</T></span></span>}
                  </span>
                  <span className="beo-row__end">{line.quantity}</span>
                </>
              );
              return (
                <li key={line.id ?? at} className={clsx("beo-pull-line", pulled && "is-done")}>
                  {toggle
                    ? <label className="beo-row"><RoundCheck aria-label={`Pulled: ${line.name}`} checked={pulled} onChange={toggle} />{row}</label>
                    : <div className="beo-row"><span className="beo-row__mark">{pulled && <><Check size={20} aria-hidden /><span className="sr-only"><T id="beo-details.pulled">Pulled</T></span></>}</span>{row}</div>}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
