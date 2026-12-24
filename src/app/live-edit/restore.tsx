import type { DeletableEntity } from "../../../shared/deletions";
import { confirmDialog } from "../../components/shared/dialog";
import { ApiRequestError } from "../../services/core";
import { deletionsApi } from "../../services/deletions";
import { T } from "../copy";

// Restores deleted records. An event has one BEO, so a deleted BEO whose event
// has another can only take its place: the person is asked first, and the
// current one then goes to Deleted records. False when they said no, which
// restores nothing.
export async function restoreRecords(entityType: DeletableEntity, ids: string[]): Promise<boolean> {
  try {
    await deletionsApi.restore(entityType, ids);
    return true;
  } catch (cause) {
    if (!(cause instanceof ApiRequestError) || cause.code !== "BEO_EXISTS") throw cause;
  }
  const swap = await confirmDialog({
    title: <T id="shared.restore-beo.title">Swap the two BEOs?</T>,
    body: <T id="shared.restore-beo.body">This event already has a BEO. Restoring this one puts it back as the event's BEO, and the current one moves to Deleted Records.</T>,
    confirmLabel: <T id="shared.restore-beo.confirm">Swap BEOs</T>,
  });
  if (swap) await deletionsApi.restore(entityType, ids, true);
  return swap;
}
