import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { T } from "../../../app/copy";
import { generalCard } from "../../../../shared/page-layout-defaults";
import { EmailSettings } from "../../home/notification-settings";
import { GeneralCard } from "./general";
import { KeyboardShortcutsCard } from "./keyboard-shortcuts";

// Settings › Settings: each person's own switches in one card, whose title
// starts hidden, the notifications they get and their keyboard shortcuts. Its page layout is the former
// "My notifications" page's (settings.notifications), so a layout saved there
// still applies.
const columns = { above: ["general"], columns: [["email-settings", "keyboard-shortcuts"]] };
export function MySettingsPage() {
  return <PageGrid pageKey="settings.notifications" columns={columns}>
    <Block id="general" name="General" h={generalCard.h} titleHidden={generalCard.titleHidden} fold={false}><GeneralCard /></Block>
    <Block id="email-settings" name="My notifications" h={14}>
      <EmailSettings collapsible title={<T id="settings.settings-page.email-settings">My notifications</T>} />
    </Block>
    <Block id="keyboard-shortcuts" name="Keyboard shortcuts" h={18}><KeyboardShortcutsCard /></Block>
  </PageGrid>;
}
