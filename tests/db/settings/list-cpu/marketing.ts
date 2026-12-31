import { sql } from "drizzle-orm";
import { LIST_PAGE } from "../../../../shared/list-pages";
import { designTabs, MAX_PREVIEW_LENGTH } from "../../../../shared/marketing";
import type { PortionSet } from "./portion";

// The lists of Marketing: 600 orders, each for an event; 600 leads from social
// media, received before every other lead; every event on Marketing › Events,
// with a venue, a poster, a menu and a schedule; and 600 Canva designs, every
// second one for an event, each with a picture of the largest size, which no list
// may read.
const picture = "data:image/jpeg;base64,";
export const marketing: PortionSet = {
  seed: async (db) => {
    await db.execute(sql`
      insert into marketing_orders (title, placed, placed_on, ordered_from, tracking_number, status, pickup_by_id, pickup_date, event_id, cost_cents, notes)
      select '200 Movie Night Flyers ' || n, true, (now() - n * interval '1 day')::date, 'UPS Store', '1Z999AA1' || lpad(n::text, 10, '0'),
        case when n % 5 = 0 then 'placed' else 'picked_up' end, (select id from users order by id limit 1), (now() - (n - 7) * interval '1 day')::date,
        (select id from events order by starts_at offset (n % 600) limit 1), 12050, 'Folded, on the heavier paper. Ask for the manager at the counter.'
      from generate_series(1, 600) as n
    `);
    await db.execute(sql`
      insert into leads (name, source, social_handle, email, phone, message, status, assigned_salesperson_id, received_at)
      select 'Social Lead ' || n, (array['Instagram', 'Facebook', 'TikTok', 'LinkedIn'])[n % 4 + 1], 'synthetic.person.' || n, 'person' || n || '@example.com', '202-555-0142',
        'We saw your movie night and would like the same for about forty people in the spring. Do you have a menu we could look at?',
        'inquiry', (select id from users order by id limit 1), now() - interval '3 years' - n * interval '1 hour'
      from generate_series(1, 600) as n
    `);
    await db.execute(sql`insert into venues (name, address) select 'Venue ' || n, n || ' Example Street' from generate_series(1, 20) as n`);
    await db.execute(sql`
      create temporary table seeded_posters as
      select e.id as event_id, gen_random_uuid() as file_id, (row_number() over (order by e.starts_at, e.id))::int as n from events e
    `);
    await db.execute(sql`
      insert into attachments (id, record_type, record_id, document_id, file_name, doc_type, status, variants)
      select file_id, 'event', event_id, file_id, 'Movie Night Poster ' || n || '.jpg', 'photo', 'ready', jsonb_build_array(
        jsonb_build_object('name', 'thumb', 'key', 'event/' || event_id || '/' || file_id || '/thumb.jpg', 'contentType', 'image/jpeg', 'size', 18000),
        jsonb_build_object('name', 'display', 'key', 'event/' || event_id || '/' || file_id || '/display.jpg', 'contentType', 'image/jpeg', 'size', 240000))
      from seeded_posters
    `);
    await db.execute(sql`
      update events e set marketing = true, internal = true, guest_count = 80, ends_at = e.starts_at + interval '3 hours', poster_attachment_id = p.file_id,
        venue_id = (select id from venues order by name offset (p.n % 20) limit 1)
      from seeded_posters p where p.event_id = e.id
    `);
    await db.execute(sql`insert into kitchen_menus (event_id) select event_id from seeded_posters`);
    await db.execute(sql`
      insert into event_timeline_entries (event_id, kind, starts_at, ends_at, activity)
      select e.id, 'event', e.starts_at + step * interval '1 hour', e.starts_at + (step + 1) * interval '1 hour', 'Part ' || step from events e, generate_series(0, 2) as step
    `);
    await db.execute(sql`
      insert into canva_designs (title, url, tab, event_id, preview, created_at)
      select 'Movie Night Poster ' || n, 'https://www.canva.com/design/DAExample' || n || '/view', (${`{${designTabs.join(",")}}`}::text[])[n % ${designTabs.length}::int + 1],
        case when n % 2 = 0 then (select event_id from seeded_posters p where p.n = g.n) end,
        ${picture} || repeat('A', ${MAX_PREVIEW_LENGTH - picture.length}::int), now() - n * interval '1 hour'
      from generate_series(1, 600) as g(n)
    `);
    await db.execute(sql`drop table seeded_posters`);
  },
  portions: [
    { name: "Marketing's Orders", path: "/api/marketing/orders", largest: LIST_PAGE.marketingOrders },
    { name: "Social Leads", path: "/api/marketing/social-leads", largest: LIST_PAGE.socialLeads },
    // Signing the links of a full page takes about half of the time a request has,
    // and this test has no file storage to make any.
    { name: "past Marketing events", path: "/api/marketing/events/past", largest: LIST_PAGE.pastMarketingEvents, share: 1 / 2 },
    { name: "Canva Designs", path: "/api/marketing/designs?all=true", largest: LIST_PAGE.canvaDesigns },
  ],
};
