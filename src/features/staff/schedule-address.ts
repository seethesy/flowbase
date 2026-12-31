import { useSearchParams } from "react-router-dom";
import { isLocalDate } from "../../../shared/schema-primitives";

// What Staffing › Schedule shows, kept in the page's address so that Back, a
// reload and a change of view return to it: the view (`view`, List when there is
// none) and the Grid's day (`day`, today when there is none; a wide screen shows
// that day's week).
export type ScheduleView = "list" | "grid" | "availability";

export function useScheduleAddress() {
  const [params, setParams] = useSearchParams();
  const view: ScheduleView = params.get("view") === "grid" ? "grid" : params.get("view") === "availability" ? "availability" : "list";
  const day = params.get("day");
  const set = (key: "view" | "day", value: string | null) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }, { replace: true });
  return {
    view,
    setView: (next: ScheduleView) => set("view", next === "list" ? null : next),
    day: day && isLocalDate(day) ? day : null,
    setDay: (next: string | null) => set("day", next),
  };
}
