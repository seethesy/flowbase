import { DrizzleQueryError } from "drizzle-orm";
import { expect, it } from "vitest";
import { describeError, errorFields, reportableError } from "../../worker/errors";
import { EmailSendError } from "../../worker/notifications/email";
import { DocusignError } from "../../worker/signing/docusign";

// Invented values of a record, which no description may hold. One is shaped like
// a line of a stack.
const email = "marlow.quince@example.test";
const note = "Call after six\n    at Marlow Quince (12 Alder Lane:4:2)";
// What postgres.js throws and how Drizzle wraps it.
const refused = () => Object.assign(new Error(`duplicate key value violates unique constraint "clients_email_key"`), {
  code: "23505", severity: "ERROR", table_name: "clients", constraint_name: "clients_email_key",
  detail: `Key (email)=(${email}) already exists.`, where: note,
});
const failedQuery = () => new DrizzleQueryError("insert into clients (email, note) values ($1, $2)", [email, note], refused());

const expectNoValues = (text: string) => {
  for (const value of [email, "Marlow", "Alder Lane", "insert into", "Call after six"]) expect(text).not.toContain(value);
};

it("describes a database error by its code, table and constraint, never the statement or its values", () => {
  for (const error of [refused(), failedQuery(), new Error(`Saving ${email} failed`, { cause: failedQuery() })]) {
    expect(describeError(error)).toBe("Database error 23505 (table clients, constraint clients_email_key)");
    expect(errorFields(error)).toEqual({
      source: "database", error: describeError(error), dbCode: "23505", table: "clients", constraint: "clients_email_key",
    });
    const sent = reportableError(error);
    expect(sent).toMatchObject({ name: "DatabaseError", message: describeError(error) });
    expect(sent.cause).toBeUndefined();
    expectNoValues(`${sent.stack}${JSON.stringify(sent, Object.getOwnPropertyNames(sent))}`);
    expect(sent.stack).toContain("errors.test.ts");
  }
});

it("names the column a database error is about", () => {
  const missing = Object.assign(new Error("null value"), { code: "23502", severity: "ERROR", table_name: "leads", column_name: "name" });
  expect(describeError(missing)).toBe("Database error 23502 (table leads, column name)");
});

it("describes a query that never got an answer from the database", () => {
  const lost = Object.assign(new Error("write CONNECTION_CLOSED db.example.test:5432"), { code: "CONNECTION_CLOSED" });
  expect(describeError(lost)).toBe("Database error CONNECTION_CLOSED");
  expect(errorFields(new DrizzleQueryError("select $1", [email], lost))).toMatchObject({ source: "database", dbCode: "CONNECTION_CLOSED" });
  // A value the driver couldn't send: its message may quote it.
  const unsendable = new DrizzleQueryError("select $1", [email], new TypeError(`Received '${email}'`));
  expect(describeError(unsendable)).toBe("Database error TypeError");
});

it("keeps an outside service's own message", () => {
  for (const [error, said] of [
    [new DocusignError(401, "consent_required"), "DocuSign answered 401 consent_required"],
    [new EmailSendError(503, "The email service answered 503."), "The email service answered 503."],
    [new TypeError("fetch failed"), "fetch failed"],
    [new DOMException("The operation timed out.", "TimeoutError"), "The operation timed out."],
  ] as const) expect(errorFields(error)).toEqual({ source: "service", error: said });
});

it("says what kind of mistake the code made and where", () => {
  let mistake: unknown;
  try {
    (undefined as unknown as { save: () => void }).save();
  } catch (error) {
    mistake = error;
  }
  const fields = errorFields(mistake);
  expect(fields).toMatchObject({ source: "app", error: expect.stringMatching(/^TypeError: Cannot read properties of undefined/) });
  expect(fields.at).toContain("errors.test.ts:");
  expect(describeError(mistake)).toBe(`${fields.error} (at ${fields.at})`);
  expect(reportableError(mistake)).toMatchObject({ name: "TypeError", message: expect.stringMatching(/^Cannot read/) });
});

it("leaves out the text a parse failure quotes", () => {
  for (const text of [email, `{"email": ${email}}`]) {
    let failure: unknown;
    try {
      JSON.parse(text);
    } catch (error) {
      failure = error;
    }
    expect(describeError(failure)).toContain("SyntaxError");
    expectNoValues(`${describeError(failure)}${reportableError(failure).stack}`);
  }
});

it("keeps the app's own message and whatever text was thrown", () => {
  expect(describeError(new Error("No handler is registered for job type x."))).toBe("No handler is registered for job type x.");
  expect(describeError("stopped by hand")).toBe("stopped by hand");
  expect(describeError({ message: "from another realm" })).toBe("from another realm");
  expect(describeError(undefined)).toBe("undefined");
  expect(describeError({})).toBe("An error with no message.");
  expect(describeError(new Error("x".repeat(5000)))).toHaveLength(1000);
});
