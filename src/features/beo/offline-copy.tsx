import { useSyncExternalStore } from "react";
import { Check, CloudDownload } from "lucide-react";
import { T } from "../../app/copy";
import { useAuth } from "../../app/auth";
import { useResource } from "../../app/useResource";
import { Button } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { formatBusinessDateTime } from "../../../shared/time";
import { cachedBeo } from "../../offline/db";
import { copyProblems } from "../../offline/copies";

// Make available offline, on the BEO's Document card: saves the BEO, its PDF and
// its photos on this device (src/offline). Once they are all there it reads
// Available offline with the time, and its menu brings the copy up to date or
// takes it away. Saving goes on if the page is left.
const saving = new Set<string>();
const listeners = new Set<() => void>();
const setSaving = (beoId: string, on: boolean) => {
  if (on) saving.add(beoId);
  else saving.delete(beoId);
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function OfflineCopyButton({ eventId, beoId, onError }: { eventId: string; beoId: string; onError: (message: string) => void }) {
  const userId = useAuth()?.user.id;
  const copy = useResource(["offline-beo", eventId], async () => (await cachedBeo(eventId)) ?? null);
  const busy = useSyncExternalStore(subscribe, () => saving.has(beoId));
  if (!userId || copy.data === undefined) return null;
  const run = async (work: (offline: typeof import("../../offline/sync")) => Promise<void>) => {
    onError("");
    setSaving(beoId, true);
    try {
      await work(await import("../../offline/sync"));
    } catch (cause) {
      onError(navigator.onLine === false ? copyProblems.offline : (cause as Error).message);
    } finally {
      setSaving(beoId, false);
    }
  };
  const save = () => void run((offline) => offline.saveOfflineBeo(userId, beoId));
  if (busy)
    return (
      <Button variant="outline" disabled aria-busy>
        <CloudDownload size={14} aria-hidden /><T id="beo-page.offline.saving">Saving…</T>
      </Button>
    );
  if (!copy.data)
    return (
      <Button variant="outline" onClick={save}>
        <CloudDownload size={14} aria-hidden /><T id="beo-page.offline.make">Make available offline</T>
      </Button>
    );
  const when = formatBusinessDateTime(copy.data.syncedAt);
  return (
    <Dropdown aria-label={`Available offline · ${when}`} value=""
      summary={<><Check size={14} aria-hidden /><T id="beo-page.offline.available" values={{ when }}>{"Available offline · {when}"}</T></>}
      options={[
        { value: "update", text: "Update now", label: <T id="beo-page.offline.update">Update now</T> },
        { value: "remove", text: "Remove from this device", label: <T id="beo-page.offline.remove">Remove from this device</T> },
      ]}
      onValueChange={(value) => (value === "update" ? save() : void run((offline) => offline.removeOfflineBeo(eventId)))} />
  );
}
