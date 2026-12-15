// @vitest-environment node
import { resolve } from "node:path";
import { expect, it } from "vitest";
// @ts-expect-error Build-time source scanner.
import { layoutRowCoverage } from "../../scripts/layout-row-coverage.mjs";

const fixture = resolve("src/features/__row-fixture.tsx");
const scan = (text: string) => layoutRowCoverage(process.cwd(), { [fixture]: text }).missing as string[];

it("FLOW-432: every header button, heading action and filter is a layout item", () => {
  const result = layoutRowCoverage(process.cwd());
  // Wrappers that pass their children into a PageHeader are checked too.
  expect(result.containers).toEqual(expect.arrayContaining(["EventsHeading", "PageHeader"]));
  expect(result.missing).toEqual([]);
});

it("FLOW-432 AC4: an unregistered header button, heading action or filter fails", () => {
  const missing = scan(`
    export function Fixture() {
      return <>
        <PageHeader title="X"><Button onClick={go}>New</Button><Button><T id="fixture.ok">Ok</T></Button></PageHeader>
        <EventsHeading tab="overview">{show && <NewThingButton />}</EventsHeading>
        <Section title="Y" action={<><Button>Add</Button><LayoutItem id="fixture.more"><Button>More</Button></LayoutItem></>}>body</Section>
        <FilterBar><Dropdown aria-label="Owner" /><FormField label={<T id="fixture.from">From</T>}><input /></FormField></FilterBar>
        <FilterBar table="leads.inbox.table"><Dropdown aria-label="Skipped: table filters use FilterItem" /></FilterBar>
      </>;
    }`);
  expect(missing.map((line) => line.replace(/^.*?: /, ""))).toEqual([
    "<Button> in <PageHeader> needs a <LayoutItem id> or a <T id> inside it.",
    "<NewThingButton> in <EventsHeading> needs a <LayoutItem id> or a <T id> inside it.",
    "<Button> in <Section action> needs a <LayoutItem id> or a <T id> inside it.",
    "<Dropdown> in <FilterBar> needs a <LayoutItem id> or a <T id> inside it.",
  ]);
});

it("checks the main action and Edit a page passes to the record header rule; Documents and More get their ids there", () => {
  const missing = scan(`
    export function Fixture() {
      return <PageHeader title="X">
        <RecordHeaderActions main={ready && <Button onClick={pay}>Pay</Button>} edit={<RecordEditActions editing={false} />}
          documents={<EventDocsMenu eventId="e" />} more={[]} />
      </PageHeader>;
    }`);
  expect(missing.map((line) => line.replace(/^.*?: /, ""))).toEqual([
    "<Button> in <RecordHeaderActions main> needs a <LayoutItem id> or a <T id> inside it.",
  ]);
});
