// @vitest-environment node
import { resolve } from "node:path";
import { expect, it } from "vitest";
// @ts-expect-error Build-time source scanner.
import { layoutRowCoverage } from "../../scripts/layout-row-coverage.mjs";

const fixture = resolve("src/features/__row-fixture.tsx");
const scan = (text: string) => layoutRowCoverage(process.cwd(), { [fixture]: text }).missing as string[];

it("every header button, heading action and filter is a layout item", () => {
  const result = layoutRowCoverage(process.cwd());
  // Wrappers that pass their children into a PageHeader are checked too.
  expect(result.containers).toEqual(expect.arrayContaining(["EventsHeading", "PageHeader"]));
  expect(result.missing).toEqual([]);
});

it("an unregistered header button, heading action or filter fails", () => {
  const missing = scan(`
    export function Fixture() {
      return <>
        <PageHeader title="X"><Button onClick={go}>New</Button><Button><T id="fixture.ok">Ok</T></Button></PageHeader>
        <EventsHeading tab="overview">{show && <NewThingButton />}</EventsHeading>
        <Section title="Y" action={<><Button>Add</Button><LayoutItem id="fixture.more"><Button>More</Button></LayoutItem></>}>body</Section>
      </>;
    }`);
  expect(missing.map((line) => line.replace(/^.*?: /, ""))).toEqual([
    "<Button> in <PageHeader> needs a <LayoutItem id> or a <T id> inside it.",
    "<NewThingButton> in <EventsHeading> needs a <LayoutItem id> or a <T id> inside it.",
    "<Button> in <Section action> needs a <LayoutItem id> or a <T id> inside it.",
  ]);
});

it("a filter the editor can't list, or one that would keep filtering off the bar, fails", () => {
  const missing = scan(`
    export function Fixture() {
      const filters = useFilterSet({ search: [search, setSearch, ""], owner: [owner, setOwner, []] });
      return <>
        <FilterBar table="leads.inbox.table" state={filters}>
          <FilterItem id="search" name="Search"><SearchInput copyId="fixture.search" /></FilterItem>
          {show && <MultiFilter label="Owner" />}
          <span className="result-count"><T id="fixture.count">3 leads</T></span>
        </FilterBar>
        <FilterBar state={{ ...filters, also: more }}><SearchInput copyId="fixture.search" /></FilterBar>
        <FilterBar state={filters}>
          <LayoutItem id="fixture.owner"><MultiFilter label="Owner" /></LayoutItem>
          <LayoutItem id="fixture.views"><Button>Table</Button></LayoutItem>
          <FilterItem id="fixture.type" name="Type" keys={["type"]}><MultiFilter label="Type" /></FilterItem>
        </FilterBar>
        <FilterBar table="leads.inbox.table"><FilterItem id="Owner" name="Owner"><MultiFilter label="Owner" /></FilterItem></FilterBar>
      </>;
    }`);
  expect(missing.map((line) => line.replace(/^.*?: /, ""))).toEqual([
    "<MultiFilter> in <FilterBar> needs a <FilterItem id name> around it (a <LayoutItem id> when it isn't a filter).",
    "<SearchInput> in <FilterBar> needs a <FilterItem id name> around it (a <LayoutItem id> when it isn't a filter).",
    "<LayoutItem> in <FilterBar> holds a filter: use <FilterItem id name>.",
    '<FilterItem> in <FilterBar> sets "type", which isn\'t in the bar\'s state.',
    '<FilterItem> in <FilterBar> needs an id in lower-case words joined by "-", not "Owner".',
    "<FilterItem> in <FilterBar> needs the bar's state, so it stops filtering when it is off the bar.",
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
