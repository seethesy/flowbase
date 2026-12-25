import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { Button } from "./shared";
import { request } from "../services/core";
import { optimisticSetting } from "../app/optimistic";
import { queryClient } from "../app/queryClient";
import { T, useCopy } from "../app/copy";
import { useCrmName } from "../app/crm-name";
import { withCrmName } from "../../shared/crm-name";
import { compareVersions, shouldShowUpdateNote, versionNoticeSchema, versionSchema } from "../../shared/changelog";
import { APP_VERSION as appVersion } from "../../shared/version";
import "../features/home/help.css";

export const versionNoticeApi = {
  get: () => request(versionNoticeSchema, "/api/auth/version-notice"),
  dismiss: (version: string) => request(versionNoticeSchema, "/api/auth/version-notice/dismiss", "POST", { version }),
};

const noticeKey = ["version-notice"];

// Saves the running version as seen. A failed save leaves the note gone for
// now; it comes back on the next load.
function recordVersion() {
  const seen = () => ({ seenVersion: appVersion });
  void optimisticSetting(noticeKey, seen, () => versionNoticeApi.dismiss(appVersion).then(seen, seen));
}

// The first time someone opens the app on a new version, a note in
// the bottom corner says so, with the top three changes and See what's new.
// Closing it (or opening What's new) is saved on their user, so it shows once
// per version on every device. Someone never recorded (a new user, or everyone
// on the day this shipped) gets no note: their current version is recorded
// quietly, and the next release is the first they hear about.
export function UpdateNote() {
  const notice = useQuery({ queryKey: noticeKey, queryFn: versionNoticeApi.get, staleTime: Infinity, retry: false }, queryClient);
  const crmName = useCrmName();
  const closeLabel = useCopy("update-note.update-note.close", "Close");
  const seenVersion = notice.data?.seenVersion;
  useEffect(() => {
    if (seenVersion === null) recordVersion();
  }, [seenVersion]);
  // Every release's changes load apart from the first screen, and only for
  // someone who last saw an older version, so the first load stays the same
  // size as releases add up.
  const behind = !!seenVersion && versionSchema.safeParse(seenVersion).success && compareVersions(appVersion, seenVersion) > 0;
  const log = useQuery({
    queryKey: ["changelog"],
    queryFn: () => import("../features/home/changelog-data").then((module) => module.changelog),
    enabled: behind,
    staleTime: Infinity,
  }, queryClient);
  const changelog = log.data;
  if (!notice.data || !changelog || !shouldShowUpdateNote(notice.data.seenVersion, appVersion, changelog)) return null;
  const release = changelog.versions.find((item) => item.version === appVersion);
  if (!release) return null;
  const top = release.entries.slice(0, 3);
  const more = release.entries.length - top.length;
  return (
    <aside className="update-note" aria-labelledby="update-note-title">
      <div className="update-note-head">
        <h2 id="update-note-title">
          <T id="update-note.update-note.title" values={{ version: appVersion }}>{"{crmName} was updated to v{version}"}</T>
        </h2>
        <Button variant="ghost" size="icon" aria-label={closeLabel} data-copy-id="update-note.update-note.close" onClick={recordVersion}>
          <X size={14} aria-hidden="true" />
        </Button>
      </div>
      <ul className="update-note-list">
        {top.map((entry, index) => <li key={index}>{withCrmName(entry.text, crmName)}</li>)}
      </ul>
      {more > 0 && (
        <p className="muted update-note-more">
          <T id="update-note.update-note.more" values={{ count: more }}>{"…and {count} more."}</T>
        </p>
      )}
      <div>
        <Button asChild onClick={recordVersion}>
          <Link to="/help/changelog"><T id="update-note.update-note.see">See What's New</T></Link>
        </Button>
      </div>
    </aside>
  );
}
