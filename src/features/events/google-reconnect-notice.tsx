import { Link } from "react-router-dom";
import { T } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { googleCalendarApi } from "../../services/google-calendar";
import { mySettingsLink } from "../../../shared/settings-tabs";

// The calendar's one line when Google stopped accepting the viewer's Google
// Calendar connection (409 GOOGLE_RECONNECT). Connecting, reconnecting and
// disconnecting are in Settings.
export function GoogleReconnectNotice() {
  const status = useResource(["google-calendar"], googleCalendarApi.status);
  if (!status.data?.configured || !status.data.connected || !status.data.needsReconnect) return null;
  return (
    <p role="status" className="calendar-google-notice">
      <T id="calendar.google.needs-reconnecting">Google Calendar needs reconnecting.</T>{" "}
      <Link className="tap-target" to={mySettingsLink}><T id="calendar.google.reconnect-in-my-settings">Reconnect in Settings</T></Link>
    </p>
  );
}
