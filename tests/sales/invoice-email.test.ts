import { inflateSync } from "node:zlib";
import { encode } from "uqr";
import { describe, expect, it } from "vitest";
import { addressesIn, defaultInvoiceEmail, fillInvoiceEmail, invoiceEmailFields, invoiceEmailValues, invoiceSendSchema } from "../../shared/invoice-email";
import { qrImage } from "../../shared/qr-image";
import { companyProfileSchema } from "../../shared/settings";

const values = invoiceEmailValues({ clientName: "Alex Example", eventTitle: "Example gala", eventDate: "2026-12-31", number: "INV-1231", amountTotal: 116000, balanceDue: 66000 });

describe("the invoice email's wording", () => {
  it("fills every field from the invoice and leaves other braces as typed", () => {
    expect(fillInvoiceEmail(invoiceEmailFields.map((field) => `{${field}}`).join("|"), values))
      .toBe(`Alex Example|Example gala|${values.event_date}|INV-1231|$1,160.00|$660.00`);
    expect(values.event_date).toContain("2026");
    expect(fillInvoiceEmail("{unknown} {constructor} { client }", values)).toBe("{unknown} {constructor} { client }");
  });
  it("starts with a subject and message that leave no field unfilled", () => {
    for (const text of [defaultInvoiceEmail.subject, defaultInvoiceEmail.body]) expect(fillInvoiceEmail(text, values)).not.toMatch(/[{}]/);
  });
  it("gives a company profile saved before it existed the defaults", () => {
    expect(companyProfileSchema.parse({ name: "Example Catering" })).toMatchObject({ invoiceEmail: defaultInvoiceEmail, invoiceDueDays: 7 });
  });
  it.each([[-1], [366], [1.5], [Number.NaN]])("refuses %s days to pay", (invoiceDueDays) => {
    expect(companyProfileSchema.safeParse({ name: "Example Catering", invoiceDueDays }).success).toBe(false);
  });
});

describe("who it goes to", () => {
  it("reads several addresses, once each", () => {
    expect(addressesIn(" alex@example.com, billing@example.com;alex@example.com\nsam@example.com ")).toEqual(["alex@example.com", "billing@example.com", "sam@example.com"]);
    expect(addressesIn(" , ")).toEqual([]);
  });
  it.each([[["alex"]], [[""]], [[]], [["a@example.com,b@example.com"]], [["Alex<a@example.com>"]], [Array.from({ length: 11 }, (_, index) => `a${index}@example.com`)]])("refuses %j", (to) => {
    expect(invoiceSendSchema.safeParse({ updatedAt: "2026-12-31T12:00:00.000Z", email: { to, subject: "Invoice", body: "Attached" } }).success).toBe(false);
  });
});

it("draws the QR code of an address as a PNG, module for module", () => {
  const url = "https://square.example/pay/invoice-1";
  const { data, size } = encode(url, { ecc: "M", border: 4 });
  const image = qrImage(url, 96);
  const png = Buffer.from(image.data);
  expect(image).toMatchObject({ type: "png", width: 96, height: 96 });
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
  const length = png.readUInt32BE(33);
  const rows = inflateSync(png.subarray(41, 41 + length));
  const stride = Math.ceil(size / 8) + 1;
  expect(rows).toHaveLength(stride * size);
  const dark = Array.from({ length: size }, (_, y) => Array.from({ length: size }, (__, x) => !(rows[y * stride + 1 + (x >> 3)] & (0x80 >> (x & 7)))));
  expect(dark).toEqual(data);
});
