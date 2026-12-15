import { changelogSchema, currentRelease } from "../../../shared/changelog";
import { APP_VERSION } from "../../../shared/version";
import { formatBusinessDate } from "../../../shared/time";
import released from "../../../shared/changelog.json";

// The released versions, bundled with the app: no request needed.
// Unreleased entries (changelog/unreleased/) are never imported, so they never show.
export const changelog = changelogSchema.parse(released);
export const appVersion = APP_VERSION;
export const runningRelease = currentRelease(changelog, APP_VERSION);

// "Dec 9, 2026" from "2026-12-09".
export const releaseDate = (date: string) => formatBusinessDate(date);
