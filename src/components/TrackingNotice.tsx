import { useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { Timer } from "lucide-react";
import { Button } from "./ui/button";
import { useBusinessSettings } from "../services/settings";
import { trackingNoticeApi } from "../services/time-tracking";
import { optimisticSetting } from "../app/optimistic";
import { queryClient } from "../app/queryClient";
import { T } from "../app/copy";
import { useCrmName } from "../app/crm-name";
import { counted } from "../../shared/plural";
import "../features/staff/time-tracking.css";

// The idle cutoff is a business setting. The same words are in Company settings ›
// Staff › Time tracking and on the Help page. Changing them means showing the
// notice again to everyone who dismissed it (a migration that clears
// users.tracking_notice_seen_at).
export const trackingNoticeText = (idleMinutes: number, crmName: string) =>
  `${crmName} records how long you actively work on each screen, so the team can see the effort behind each booking and everyone's workload. Only time inside ${crmName} counts: time stops when this tab is hidden or after ${counted(idleMinutes, "minute")} without typing or clicking. ` +
  `${crmName} also counts clicks on its buttons, workflow steps and errors to find slow workflows. Those counts show people as numbered codes, not names, and ${crmName} never collects what you type, your notes or audio.`;

const noticeKey = ["tracking-notice"];
const phoneQuery = "(max-width: 767px)";
const phoneMedia = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(phoneQuery) : null);
const usePhone = () => useSyncExternalStore(
  (changed) => {
    const media = phoneMedia();
    media?.addEventListener("change", changed);
    return () => media?.removeEventListener("change", changed);
  },
  () => phoneMedia()?.matches ?? false,
  () => false,
);

// One line, with More for the full text and Got it, until the person
// presses Got it, which is saved on their user so it stays gone on every device
// and browser. It shows nothing until the server says it isn't dismissed. The
// app shell shows it above the tabs; on a phone the page header shows it below
// the page title instead (`placement`, at the phone width).
export function TrackingNotice({ placement = "shell" }: { placement?: "shell" | "header" }) {
  const phone = usePhone();
  const here = placement === "header" ? phone : !phone;
  // The app's client, named so pages render without a QueryClientProvider too.
  const notice = useQuery({ queryKey: noticeKey, queryFn: trackingNoticeApi.get, staleTime: Infinity, retry: false, enabled: here }, queryClient);
  const [more, setMore] = useState(false);
  if (!here || notice.data?.seen !== false) return null;
  const dismiss = () => {
    const seen = () => ({ seen: true });
    // A failed save leaves it gone for now; it comes back on the next load.
    void optimisticSetting(noticeKey, seen, () => trackingNoticeApi.dismiss().then(seen, seen));
  };
  return (
    <aside className={`demo-callout tracking-notice tracking-notice--${placement}${more ? " is-open" : ""}`} aria-label="Time Tracking and Usage">
      <Timer size={14} aria-hidden="true" className="tracking-notice-icon" />
      <p>
        <T id="tracking-notice.tracking-notice.summary">Time tracking and click counts are on. Typing is never kept.</T>{" "}
        <button type="button" className="link-button" aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? <T id="tracking-notice.tracking-notice.less">Less</T> : <T id="tracking-notice.tracking-notice.more">More</T>}
        </button>
        {more && <FullText />}
      </p>
      <Button variant="outline" onClick={dismiss}>
        <T id="tracking-notice.tracking-notice.got-it">Got It</T>
      </Button>
    </aside>
  );
}

function FullText() {
  const idleMinutes = useBusinessSettings().defaults.idleCutoffMinutes;
  return <span className="tracking-notice-full">{trackingNoticeText(idleMinutes, useCrmName())}</span>;
}
