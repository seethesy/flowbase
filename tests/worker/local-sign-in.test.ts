import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { jwtVerify } from "jose";
import { seedUsers } from "../../worker/db/seed";
import { localSignIn, LOCAL_SIGN_IN_PATH } from "../e2e/local-sign-in";
import { testIssuer, testSessionKey, testSigningKey } from "../e2e/test-auth";

// Running the app on a developer's machine signs in as a person from the
// development seed, with the same test key the browser tests use.
const open = (query = "") => localSignIn(new Request(`http://localhost:8787${LOCAL_SIGN_IN_PATH}${query}`));

describe("the local test sign-in", () => {
  it("lists every person of the development seed", async () => {
    const html = await (await open()).text();
    for (const user of seedUsers) expect(html).toContain(`?as=${user.id}">${user.name}</a>`);
  });

  it("leaves the picked person's session in the browser and opens the app", async () => {
    const person = seedUsers[2];
    const html = await (await open(`?as=${person.id}`)).text();
    const script = /<script>(.*)<\/script>/s.exec(html)![1];
    const stored = new Map<string, string>();
    let opened = "";
    new Function("localStorage", "location", script)(
      { setItem: (key: string, value: string) => stored.set(key, value) },
      { replace: (to: string) => (opened = to) },
    );
    expect(opened).toBe("/");
    const session = JSON.parse(stored.get(testSessionKey)!);
    expect(session.expires_at).toBeGreaterThan(Date.now() / 1000 + 3600);
    const { payload } = await jwtVerify(session.access_token, testSigningKey, { issuer: testIssuer, audience: "authenticated" });
    expect(payload).toMatchObject({ sub: person.authId, email: person.email });
  });

  it("answers not found for anyone outside the seed", async () => {
    expect((await open("?as=36000000-0000-4000-8000-000000000003")).status).toBe(404);
  });

  it("never reaches the app that is deployed", () => {
    const sources = readdirSync("worker", { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts"));
    expect(sources.length).toBeGreaterThan(50);
    expect(sources.filter((file) => /tests\/|test-sign-in/.test(readFileSync(`worker/${file}`, "utf8").replace(/^\s*(\/\/|\*).*$/gm, "")))).toEqual([]);
  });
});
