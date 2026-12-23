import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { DEFAULT_CRM_NAME } from "../../../shared/crm-name";
import { defaultCompanyProfile, settingSchemas } from "../../../shared/settings";

// A database in use (it has a user when the migration runs) starts as "Ace CRM",
// a new one as "Flowbase". Saved wording that writes either name out names the
// CRM instead. The statements run against a scratch schema with synthetic
// tables, so the real, already-migrated tables are untouched.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => undefined });
afterAll(async () => { await client.end(); });

const [addColumn, ...statements] = readFileSync(new URL("../../../drizzle/0239_flow_1096_crm_name.sql", import.meta.url), "utf8")
  .split("--> statement-breakpoint")
  .map((one) => one.trim())
  .filter(Boolean);
type Start = { users?: number; company?: Record<string, unknown>; copy?: Record<string, string>; times?: number };

// Runs the migration against a scratch schema and returns the saved company, as
// stored, and the saved wording by key.
async function migrated(schema: string, { users = 0, company, copy = {}, times = 1 }: Start) {
  return client.begin(async (tx) => {
    await tx.unsafe(`create schema ${schema}`);
    await tx.unsafe(`set local search_path to ${schema}`);
    await tx.unsafe(`create table users (id uuid primary key default gen_random_uuid())`);
    await tx.unsafe(`create table google_calendar_connections (id uuid primary key default gen_random_uuid())`);
    await tx.unsafe(`create table settings (id uuid primary key default gen_random_uuid(), key text not null unique, value jsonb not null)`);
    await tx.unsafe(`create table ui_copy (id uuid primary key default gen_random_uuid(), key text not null unique, text text not null)`);
    for (let i = 0; i < users; i += 1) await tx.unsafe(`insert into users default values`);
    if (company) await tx.unsafe(`insert into settings (key, value) values ('company', '${JSON.stringify(company)}'::jsonb)`);
    for (const [key, text] of Object.entries(copy)) await tx.unsafe(`insert into ui_copy (key, text) values ($1, $2)`, [key, text]);
    await tx.unsafe(addColumn);
    for (let i = 0; i < times; i += 1) for (const statement of statements) await tx.unsafe(statement);
    const [saved] = await tx.unsafe(`select value from settings where key = 'company'`);
    const texts = await tx.unsafe(`select key, text from ui_copy`);
    await tx.unsafe(`drop schema ${schema} cascade`);
    return {
      company: saved?.value as Record<string, unknown> | undefined,
      copy: Object.fromEntries(texts.map((row) => [row.key as string, row.text as string])),
    };
  });
}

describe("CRM name migration", () => {
  it("names a database in use Ace CRM and keeps the rest of its company profile", async () => {
    const { company } = await migrated("crm_name_used", { users: 2, company: { name: "Example Catering", phone: "(555) 010-0100" } });
    expect(company).toEqual({ name: "Example Catering", phone: "(555) 010-0100", crmName: "Ace CRM" });
  });

  it("names a database in use Ace CRM also where the company was never saved, with the profile it already showed", async () => {
    const { company } = await migrated("crm_name_unsaved", { users: 1 });
    expect(settingSchemas.company.parse(company)).toEqual({ ...defaultCompanyProfile, crmName: "Ace CRM" });
  });

  it("leaves a new database without a name, so it starts as Flowbase", async () => {
    expect((await migrated("crm_name_new", {})).company).toBeUndefined();
    expect(DEFAULT_CRM_NAME).toBe("Flowbase");
    expect(defaultCompanyProfile.crmName).toBe("Flowbase");
    // A company saved without a CRM name reads as the default too.
    const { company } = await migrated("crm_name_new_company", { company: { name: "Example Catering" } });
    expect(company).toEqual({ name: "Example Catering" });
    expect(settingSchemas.company.parse({ ...defaultCompanyProfile, crmName: undefined }).crmName).toBe("Flowbase");
  });

  it("keeps a name that is already set", async () => {
    const { company } = await migrated("crm_name_named", { users: 1, company: { name: "Example Catering", crmName: "Harbor CRM" } });
    expect(company).toEqual({ name: "Example Catering", crmName: "Harbor CRM" });
  });

  it("makes saved wording follow the CRM name, except addresses and longer words, also when it runs twice", async () => {
    const start = {
      users: 1,
      copy: {
        "example.welcome": "Welcome to Ace CRM",
        "example.possessive": "Flowbase's pages, on FLOWBASE. Ask \"flowbase\".",
        "example.address": "Write to help@flowbase or see flowbase.example.com",
        "example.word": "Flowbases and my-flowbase",
        "example.other": "Save changes",
      },
    };
    const after = {
      "example.welcome": "Welcome to {crmName}",
      "example.possessive": "{crmName}'s pages, on {crmName}. Ask \"{crmName}\".",
      "example.address": "Write to help@flowbase or see flowbase.example.com",
      "example.word": "Flowbases and my-flowbase",
      "example.other": "Save changes",
    };
    expect((await migrated("crm_name_copy", start)).copy).toEqual(after);
    expect((await migrated("crm_name_copy_twice", { ...start, times: 2 })).copy).toEqual(after);
  });
});
