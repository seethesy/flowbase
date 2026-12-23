import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { T } from "../../../app/copy";
import { generalCard } from "../../../../shared/page-layout-defaults";
import { EmailSettings } from "../../home/notification-settings";
import { GeneralCard } from "./general";

// Settings › Settings: each person's own switches in one card, whose title
// starts hidden, and the notifications they get. Its page layout is the former
// "My notifications" page's (settings.notifications), so a layout saved there
// still applies.
const columns = { above: ["general"], columns: [["email-settings"]] };
export function MySettingsPage() {
  return <PageGrid pageKey="settings.notifications" columns={columns}>
    <Block id="general" name="General" h={generalCard.h} titleHidden={generalCard.titleHidden} fold={false}><GeneralCard /></Block>
    <Block id="email-settings" name="My notifications" h={14}>
      <EmailSettings collapsible title={<T id="settings.settings-page.email-settings">My notifications</T>} />
    </Block>
  </PageGrid>;
}
