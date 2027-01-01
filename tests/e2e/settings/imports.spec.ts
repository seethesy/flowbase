import { eq } from "drizzle-orm";
import { strToU8, zipSync } from "fflate";
import { test, expect, type Page } from "../auth-fixture";
import { choose } from "../dropdown";
import { browserDb } from "../database";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";

// Data import framework on the real Worker and database, signed in as the
// Software Engineer who runs imports, through the browser tests' rental importer
// (tests/fixtures/rental-importer.ts). Imported quantities enter the ledger as
// count movements linked to the import.
test.use({ signInAs: "software_engineer" });

// A category heading row (SEATING), two good rows and one without a name.
const csv = [
  "SKU,Item,Section,Qty",
  "SEATING,,,",
  "CH-001,Chiavari Chair,Warehouse,120",
  "CH-002,Folding Chair,Warehouse,40",
  "CH-003,,Warehouse,5",
].join("\r\n");

async function chooseFile(page: Page) {
  await page.getByLabel("File", { exact: true }).setInputFiles({
    name: "rentals.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await expect(page.getByText("rentals.csv: 3 rows to import.")).toBeVisible();
}

test("checks rows in a dry run, then imports them and skips the row with an error", async ({
  page,
}) => {
  await page.goto("/#/developer/imports");
  await page.getByRole("link", { name: "Test rentals" }).click();
  await expect(page).toHaveURL(/#\/settings\/imports\/test_rentals$/);
  await expect(
    page.getByRole("heading", { name: "Import Test rentals", level: 1 }),
  ).toBeVisible();
  await chooseFile(page);
  // Columns map by alias; Category comes from the heading rows instead.
  await expect(page.getByLabel("Code", { exact: true })).toHaveAttribute("data-value", "0");
  await expect(page.getByLabel("Name", { exact: true })).toHaveAttribute("data-value", "1");
  await expect(page.getByLabel("Quantity", { exact: true })).toHaveAttribute("data-value", "3");
  await expect(page.getByLabel("Category", { exact: true })).toHaveAttribute("data-value", "");

  await page.getByRole("button", { name: "Check Rows" }).click();
  const summary = page.getByRole("list", { name: "Dry Run Summary" });
  await expect(summary).toContainText("2 to create");
  await expect(summary).toContainText("1 row with errors");
  await expect(
    page
      .getByRole("table", { name: "Rows With Errors" })
      .getByRole("row", { name: "5 Name is required." }),
  ).toBeVisible();
  // The dry run wrote nothing.
  expect(await browserDb((db) => db.select().from(s.allInventoryItems))).toEqual([]);

  await page.getByRole("button", { name: "Import 2 rows" }).click();
  await expect(
    page.getByText(
      "Imported rentals.csv: 2 created, 0 updated, 0 unchanged, 1 failed.",
    ),
  ).toBeVisible();
  await expect(
    page
      .getByRole("table", { name: "Rows That Failed" })
      .getByRole("row", { name: "5 Name is required." }),
  ).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Recent Imports" }).getByRole("row"),
  ).toHaveCount(2);
  await expect(
    page.getByRole("table", { name: "Recent Imports" }),
  ).toContainText(seedUsers.find((user) => user.role === "software_engineer")!.name);

  const { items, movements, log } = await browserDb(async (db) => ({
    items: await db.select().from(s.allInventoryItems),
    movements: await db.select().from(s.stockMovements),
    log: (await db.select().from(s.importLogs))[0],
  }));
  expect(items.map((item) => [item.code, item.category]).sort()).toEqual([
    ["CH-001", "SEATING"],
    ["CH-002", "SEATING"],
  ]);
  expect(log).toMatchObject({
    fileName: "rentals.csv",
    status: "completed",
    created: 2,
    failed: 1,
  });
  expect(
    movements.map((m) => [m.type, m.quantity, m.linkType, m.linkId]).sort(),
  ).toEqual([
    ["count", 120, "import", log.id],
    ["count", 40, "import", log.id],
  ]);

  // The same file again finds nothing to create.
  await chooseFile(page);
  await page.getByRole("button", { name: "Check Rows" }).click();
  await expect(summary).toContainText("0 to create");
  await expect(summary).toContainText("2 unchanged");
  await page.getByRole("button", { name: "Import 2 rows" }).click();
  await expect(
    page.getByText(
      "Imported rentals.csv: 0 created, 0 updated, 2 unchanged, 1 failed.",
    ),
  ).toBeVisible();
  const chair = await browserDb(
    async (db) =>
      (
        await db
          .select()
          .from(s.allInventoryItems)
          .where(eq(s.allInventoryItems.code, "CH-001"))
      )[0],
  );
  expect(
    await browserDb((db) =>
      db
        .select()
        .from(s.stockMovements)
        .where(eq(s.stockMovements.itemId, chair.id)),
    ),
  ).toHaveLength(1);
});

// A workbook with a notes tab before the rentals tab, as inline-string cells.
function workbook(sheets: { name: string; rows: string[][] }[]) {
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const cell = (text: string, column: number, row: number) =>
    text === "" ? "" : `<c r="${String.fromCharCode(65 + column)}${row}" t="inlineStr"><is><t>${text}</t></is></c>`;
  return Buffer.from(
    zipSync({
      "xl/workbook.xml": strToU8(`<?xml version="1.0"?><workbook ${ns}><sheets>${sheets.map((sheet, index) => `<sheet name="${sheet.name}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join("")}</sheets></workbook>`),
      "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join("")}</Relationships>`),
      ...Object.fromEntries(sheets.map((sheet, index) => [
        `xl/worksheets/sheet${index + 1}.xml`,
        strToU8(`<?xml version="1.0"?><worksheet ${ns}><sheetData>${sheet.rows.map((cells, row) => `<row r="${row + 1}">${cells.map((text, column) => cell(text, column, row + 1)).join("")}</row>`).join("")}</sheetData></worksheet>`),
      ])),
    }),
  );
}

test("a workbook with several sheets asks which one to import", async ({ page }) => {
  await page.goto("/#/settings/imports/test_rentals");
  await page.getByLabel("File", { exact: true }).setInputFiles({
    name: "Rentals.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: workbook([
      { name: "Notes", rows: [["Read me"], ["Counted in June"]] },
      { name: "Rentals", rows: csv.split("\r\n").map((line) => line.split(",")) },
    ]),
  });
  await expect(page.getByText("Rentals.xlsx has 2 sheets.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Check Rows" })).toHaveCount(0);
  await choose(page.getByRole("combobox", { name: "Sheet" }), { label: "Rentals" });
  await expect(page.getByText("Rentals.xlsx › Rentals: 3 rows to import.")).toBeVisible();
  await expect(page.getByLabel("Code", { exact: true })).toHaveAttribute("data-value", "0");
  await page.getByRole("button", { name: "Check Rows" }).click();
  const summary = page.getByRole("list", { name: "Dry Run Summary" });
  await expect(summary).toContainText("2 to create");
  await page.getByRole("button", { name: "Import 2 rows" }).click();
  await expect(page.getByText("Imported Rentals.xlsx › Rentals: 2 created, 0 updated, 0 unchanged, 1 failed.")).toBeVisible();
  expect((await browserDb((db) => db.select().from(s.importLogs)))[0].fileName).toBe("Rentals.xlsx › Rentals");
});

test("Developer › Imports offers Leads as not available yet", async ({ page }) => {
  await page.goto("/#/developer/imports");
  const leads = page.getByRole("list", { name: "Importers" }).getByRole("listitem").filter({ hasText: "Leads" });
  await expect(leads).toContainText("Importer not available yet");
  await expect(leads.getByRole("link")).toHaveCount(0);
});

// Each import has its own page with its record; a row opens it.
test("a row of Recent imports opens that import's page with its record", async ({ page }) => {
  const [log] = await browserDb((db) => db.insert(s.importLogs).values({
    module: "test_rentals", fileName: "synthetic-rentals.csv", status: "completed",
    rowCount: 4, created: 2, updated: 1, skipped: 0, failed: 1, completedAt: new Date(),
  }).returning());
  await page.goto("/#/developer/imports");
  const row = page.getByRole("table", { name: "Recent Imports" }).getByRole("row", { name: /synthetic-rentals\.csv/ });
  // The hint is the table's info tip, its text shown on hover.
  await page.getByRole("button", { name: "About This Table" }).first().hover();
  await expect(page.getByText("Click opens the page · Ctrl or middle-click opens it in a new tab")).toBeVisible();
  await page.mouse.move(0, 0);
  // The date is a real link, so Ctrl or middle-click opens a new tab.
  await expect(row.getByRole("link")).toHaveAttribute("href", `#/settings/imports/log/${log.id}`);
  await row.getByRole("cell").nth(2).click();
  await expect(page).toHaveURL(new RegExp(`#/settings/imports/log/${log.id}$`));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "synthetic-rentals.csv", level: 1 })).toBeVisible();
  const record = page.getByRole("definition").locator("xpath=ancestor::dl[1]");
  await expect(record).toContainText("Rows4");
  await expect(record).toContainText("Errors1");
  await expect(record).toContainText("Done");
  await page.getByRole("link", { name: "All Imports" }).click();
  await expect(page).toHaveURL(/#\/developer\/imports$/);
});
