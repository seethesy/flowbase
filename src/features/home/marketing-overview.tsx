import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Image as ImageIcon, Play } from "lucide-react";
import { Plural, T, LabelT } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { EmptyState, ErrorText, LoadingSkeleton, RecordBubble, Section } from "../../components/shared";
import { StatusPill, statusPillClass } from "../../components/ui/status-pill";
import { marketingApi } from "../../services/marketing";
import { influencersApi } from "../../services/influencers";
import { contentApi } from "../../services/content";
import { date as dateLabel } from "../events/event-format";
import { formatBusinessDate } from "../../../shared/time";
import { isOpenOrder, marketingOrderStatusLabels, marketingOrderStatuses, type MarketingOrder } from "../../../shared/marketing-orders";
import { CONTENT_REVIEW_ITEMS } from "../../../shared/content";
import { PosterThumb, timeRange } from "./marketing-events";
import { orderStatusTone } from "./marketing-orders";
import "./marketing-overview.css";

// Marketing › Overview's four cards: what needs attention this week. Each
// loads on its own, shows how many there are beside its title and at most a
// few rows, and links to the tab with the rest.

const ROWS = 5;

function OverviewCard({ title, count, footer, children }: { title: ReactNode; count: ReactNode; footer: ReactNode; children: ReactNode }) {
  return (
    <Section title={title} titleAside={count === null ? null : <span className="marketing-card__count">{count}</span>}>
      <div className="marketing-card">
        <div className="marketing-card__body">{children}</div>
        <p className="marketing-card__footer">{footer}</p>
      </div>
    </Section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <EmptyState title={children} description={null} />;

// 1. The next events listed on Marketing › Events, soonest first.
export function UpcomingEventsCard() {
  const events = useResource(["marketing", "events", "overview"], async () => (await marketingApi.events({})).rows);
  const rows = events.data ?? [];
  return (
    <OverviewCard title={<T id="marketing-overview.events.title">Upcoming marketing events</T>}
      count={events.data ? rows.length : null}
      footer={<Link to="/marketing/events"><T id="marketing-overview.events.all">All events</T></Link>}>
      {events.error ? <ErrorText message={events.error} />
        : !events.data ? <LoadingSkeleton />
        : !rows.length ? <Empty><T id="marketing-overview.events.empty">No marketing events coming up.</T></Empty>
        : (
          <ul className="marketing-card__rows" aria-label="Upcoming marketing events">
            {rows.slice(0, ROWS).map((row) => (
              <li key={row.id} className="marketing-card__row">
                <PosterThumb row={row} />
                <span className="marketing-card__main">
                  <RecordBubble kind="event" id={row.id} oneLine>{row.title}</RecordBubble>
                  <small className="marketing-card__meta">{dateLabel(row.date)} · {timeRange(row)}</small>
                </span>
                <StatusPill status={row.status} internal={row.internal} />
              </li>
            ))}
          </ul>
        )}
    </OverviewCard>
  );
}

// 2. Orders not picked up and not canceled, the one needed soonest first.
const openStatuses = marketingOrderStatuses.filter(isOpenOrder);
const byNeeded = (a: MarketingOrder, b: MarketingOrder) =>
  (a.pickupDate ?? "9999-12-31").localeCompare(b.pickupDate ?? "9999-12-31") || a.createdAt.localeCompare(b.createdAt);

export function OpenOrdersCard() {
  const orders = useResource(["marketing", "orders", "overview"], () => marketingApi.orders({ statuses: openStatuses }));
  const rows = (orders.data ?? []).filter((order) => isOpenOrder(order.status)).sort(byNeeded);
  return (
    <OverviewCard title={<T id="marketing-overview.orders.title">Open orders</T>}
      count={orders.data ? rows.length : null}
      footer={<Link to="/marketing/orders"><T id="marketing-overview.orders.all">All orders</T></Link>}>
      {orders.error ? <ErrorText message={orders.error} />
        : !orders.data ? <LoadingSkeleton />
        : !rows.length ? <Empty><T id="marketing-overview.orders.empty">No open orders.</T></Empty>
        : (
          <ul className="marketing-card__rows" aria-label="Open orders">
            {rows.slice(0, ROWS).map((order) => (
              <li key={order.id} className="marketing-card__row">
                <span className="marketing-card__main">
                  <Link className="marketing-card__name" to={`/marketing/orders?order=${encodeURIComponent(order.id)}`} title={order.title}>{order.title}</Link>
                  <small className="marketing-card__meta">
                    <span>{order.orderedFrom || "—"}</span>
                    <span>
                      {order.pickupDate
                        ? <T id="marketing-overview.orders.needed" values={{ date: formatBusinessDate(order.pickupDate) }}>{"Needed {date}"}</T>
                        : <T id="marketing-overview.orders.no-date">No date needed</T>}
                    </span>
                  </small>
                </span>
                <span className={statusPillClass(orderStatusTone[order.status])}>
                  <LabelT id="labels.marketing-order-status" value={order.status}>{marketingOrderStatusLabels[order.status]}</LabelT>
                </span>
              </li>
            ))}
          </ul>
        )}
    </OverviewCard>
  );
}

// 3. People tagged on a recent or coming event with no post recorded for it.
export function TaggedNotPostedCard() {
  const tags = useResource(["influencers", "unposted"], influencersApi.unposted);
  return (
    <OverviewCard title={<T id="marketing-overview.tagged.title">Tagged, not posted yet</T>}
      count={tags.data ? tags.data.count : null}
      footer={<Link to="/marketing/influencers"><T id="marketing-overview.tagged.all">All influencers</T></Link>}>
      {tags.error ? <ErrorText message={tags.error} />
        : !tags.data ? <LoadingSkeleton />
        : !tags.data.rows.length ? <Empty><T id="marketing-overview.tagged.empty">Everyone tagged has a post recorded.</T></Empty>
        : (
          <ul className="marketing-card__rows" aria-label="Tagged, not posted yet">
            {tags.data.rows.map((tag) => (
              <li key={tag.linkId} className="marketing-card__row">
                <span className="marketing-card__main">
                  <RecordBubble kind="influencer" id={tag.influencerId} oneLine>{tag.name}</RecordBubble>
                  <small className="marketing-card__meta">
                    <RecordBubble kind="event" id={tag.eventId} oneLine>{tag.eventTitle}</RecordBubble>
                    <span>{formatBusinessDate(tag.startsAt)}</span>
                  </small>
                </span>
              </li>
            ))}
          </ul>
        )}
    </OverviewCard>
  );
}

// 4. Content library items still New, newest first, as thumbnails.
export function ContentToReviewCard() {
  const review = useResource(["content-review"], contentApi.review);
  const count = review.data?.count ?? 0;
  return (
    <OverviewCard title={<T id="marketing-overview.content.title">Content to review</T>}
      count={review.data ? <Plural id="marketing-overview.content.count" count={count} one="{count} new" other="{count} new" /> : null}
      footer={<Link to="/marketing?status=new"><T id="marketing-overview.content.open">Open content</T></Link>}>
      {review.error ? <ErrorText message={review.error} />
        : !review.data ? <LoadingSkeleton />
        : !review.data.items.length ? <Empty><T id="marketing-overview.content.empty">Nothing new to review.</T></Empty>
        : (
          <ul className="marketing-review" aria-label="Content to review">
            {review.data.items.slice(0, CONTENT_REVIEW_ITEMS).map((item) => (
              <li key={item.id}>
                <Link to={`/marketing?album=${encodeURIComponent(item.album)}&status=new`} className="marketing-review__tile" title={item.title}>
                  {item.urls
                    ? <img src={item.urls.thumb} alt={item.title} loading="lazy" />
                    : <span className="marketing-review__placeholder" aria-label={item.title}><ImageIcon aria-hidden size={20} /></span>}
                  {item.kind === "video" && <span className="marketing-review__play" aria-hidden><Play size={12} /></span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
    </OverviewCard>
  );
}
