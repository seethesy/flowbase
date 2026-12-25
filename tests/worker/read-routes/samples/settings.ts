import { madeUpId, type Samples } from "../stand-in-db";

export default {
  values: {
    "ui_layout.layout": () => ({ version: 8, grid: {}, blocks: [], groups: [] }),
  },
  statements: [
    { has: "as readable", one: true, row: () => ({ readable: true }) },
    { has: "as bytes", one: true, row: () => ({ bytes: 1000 }) },
    { has: "pg_database_size", one: true, row: () => ({ dbBytes: 1000 }) },
    // The App Usage report: its population, then its figures.
    { has: "as people, count(*)::int as events", one: true, row: () => ({ people: 50, events: 1000 }) },
    { has: "as closed_at", row: (index) => ({ lead_id: madeUpId(index) }) },
    { has: "grouping(job_code)", row: (index) => ({ job_code: index ? `job-${index}` : null, total: index ? 0 : 1, active_ms: 1000, clicks: 10, people: 50 }) },
    { has: "grouping(name)", row: (index) => ({ name: index ? `error-${index}` : null, total: index ? 0 : 1, n: 10, people: 50 }) },
    { has: "with wf(workflow", row: () => ({ workflow: "", completed: 1, abandoned: 0, median_active_ms: 1000, median_clicks: 10, repeats_per_run: 0, errors: 0, people: 50 }) },
    { has: "), timed as (", row: () => ({ step: "inquiry", leads: 10, median_hours: 1, people: 50 }) },
    { has: "with named as (", row: (index) => ({ sequence: [`step-${index}`, "end"], times: 10, first_count: 20, median_ms: 1000, total_ms: 10000 }) },
  ],
  routes: {
    "/api/imports/modules/:key": { params: { key: "events" } },
    "/api/imports/:id": { values: { "import_logs.module": () => "events" } },
    "/api/notes/places/:kind/:key": { params: { kind: "event", key: madeUpId(0) } },
  },
} satisfies Samples;
