import { readFileSync } from "node:fs";
import { afterAll, expect, it } from "vitest";
import postgres from "postgres";

// The migrations that end the skills suggested for a position: the links go,
// the skills and the ones people have stay. They run against a scratch schema
// with synthetic tables, so the real, already-migrated tables are untouched.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => undefined });
afterAll(async () => { await client.end(); });

const statements = ["0238_flow_1092_detach_position_skills", "0239_flow_1092_empty_position_skills"].flatMap((name) =>
  readFileSync(new URL(`../../../drizzle/${name}.sql`, import.meta.url), "utf8")
    .split("--> statement-breakpoint").map((one) => one.trim()).filter(Boolean));

it("take a position's suggested skills away and leave people's skills, and free both sides to be deleted", async () => {
  const schema = "position_skills_migration";
  const left = await client.begin(async (tx) => {
    await tx.unsafe(`create schema ${schema}`);
    await tx.unsafe(`set local search_path to ${schema}`);
    await tx.unsafe(`create table list_values (id int primary key, label text not null)`);
    await tx.unsafe(`create table skills (id int primary key, name text not null)`);
    await tx.unsafe(`create table staff_skills (user_name text not null, skill_id int not null references skills (id), note text not null)`);
    await tx.unsafe(`create table position_skills (
      position_id int not null constraint position_skills_position_id_list_values_id_fk references list_values (id),
      skill_id int not null constraint position_skills_skill_id_skills_id_fk references skills (id), archived_at timestamptz)`);
    await tx.unsafe(`insert into list_values values (1, 'Bartender'), (2, 'Server')`);
    await tx.unsafe(`insert into skills values (1, 'Bartending'), (2, 'Serving')`);
    await tx.unsafe(`insert into staff_skills values ('Dana Fox', 1, 'Certified'), ('Kai Brooks', 2, '')`);
    await tx.unsafe(`insert into position_skills values (1, 1, null), (2, 2, now())`);
    for (const statement of statements) await tx.unsafe(statement);
    const links = await tx.unsafe(`select * from position_skills`);
    const people = await tx.unsafe(`select user_name, name, note from staff_skills join skills on skills.id = skill_id order by user_name`);
    const skills = await tx.unsafe(`select name from skills order by id`);
    // The release still serving may write a link: it no longer holds a value.
    await tx.unsafe(`insert into position_skills values (1, 1, null)`);
    await tx.unsafe(`delete from list_values where id = 1`);
    await tx.unsafe(`drop schema ${schema} cascade`);
    return { links: links.length, people: people.map((row) => ({ ...row })), skills: skills.map((row) => row.name as string) };
  });
  expect(left).toEqual({
    links: 0,
    people: [
      { user_name: "Dana Fox", name: "Bartending", note: "Certified" },
      { user_name: "Kai Brooks", name: "Serving", note: "" },
    ],
    skills: ["Bartending", "Serving"],
  });
});
