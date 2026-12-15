import { T } from "../../app/copy";
import { confirmDialog } from "../../components/shared/dialog";

// "Delete this document?" in the app's dialog (was window.confirm).
export const confirmDeleteDocument = () =>
  confirmDialog({
    title: <T id="documents.delete-confirm.title">Delete this document?</T>,
    confirmLabel: <T id="documents.delete-confirm.delete">Delete</T>,
    tone: "danger",
  });
