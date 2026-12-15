import { T } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { PageHeader } from "../../components/shared";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { BeoList } from "./beo-list";
import { ImportBeoButton } from "./import-beo";
import { NewBeoButton } from "./new-beo";

// Events › BEOs and Documents › BEOs, one layout for both tabs.
// The same BEO list, columns and actions as Leads › BEOs.
export function BeoLibrary() {
  return (
    <>
      <PageHeader pageKey="beos.library" title={<T id="beo-library.title">BEOs</T>}
        subtitle={<T id="beo-library.subtitle">Every BEO, with its status and owner.</T>}>
        {/* The same actions as Leads › BEOs. */}
        <LayoutItem id="beo-list.import-beo" name="Import BEO"><ImportBeoButton /></LayoutItem>
        <LayoutItem id="beo-list.new-beo" name="New BEO"><NewBeoButton /></LayoutItem>
      </PageHeader>
      <PageGrid pageKey="beos.library">
        <Block id="files" name="BEOs" h={24}><BeoList /></Block>
      </PageGrid>
    </>
  );
}
