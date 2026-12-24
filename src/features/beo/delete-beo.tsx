import { ConfirmationDialog } from "../../components/shared";
import { T } from "../../app/copy";
import { deletionsApi } from "../../services/deletions";

// Delete on the BEO page, behind a confirm dialog naming its event. Deleting
// archives the BEO; Company settings › History restores it.
export function DeleteBeoDialog({ beoId, eventTitle, onClose, onDeleted }: {
  beoId: string;
  eventTitle: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  return <ConfirmationDialog
    open
    onClose={onClose}
    title={<T id="beo-page.delete.title">Delete BEO?</T>}
    confirmLabel={<T id="beo-page.delete.confirm">Delete BEO</T>}
    onConfirm={async () => {
      const { skipped } = await deletionsApi.remove("beo", [beoId]);
      if (skipped.length) throw new Error(skipped[0].reason);
      onClose();
      onDeleted();
    }}
  >
    <T id="beo-page.delete.body" values={{ event: eventTitle }}>
      {"The BEO of \"{event}\" will be deleted. An Admin can restore it from Company Settings › History."}
    </T>
  </ConfirmationDialog>;
}
