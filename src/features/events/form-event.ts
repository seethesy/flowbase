import { useState } from "react";
import type { FlowEvent } from "../../../shared/core-records";
import { useResource } from "../../app/useResource";
import { eventsApi } from "../../services/core";
import type { HeldEvent } from "./event-search";

// The Event field of a form that opens with an event (an order's, a design's).
// The form keeps that event, known by its id, until another one or "No event" is
// picked: also while the event is still loading, when it couldn't be loaded, and
// when the person can't open it, who is then asked for no more than the id
// (`mayOpen`). `event` goes to the EventPicker; `changed` says that something was
// picked here.
export function useFormEvent(start: (HeldEvent & { mayOpen?: boolean }) | null) {
  const mayOpen = start !== null && start.mayOpen !== false;
  const loaded = useResource(["events", "one", start?.id ?? "none"], () => eventsApi.get(start!.id), { enabled: mayOpen });
  const [picked, pick] = useState<FlowEvent | null>();
  const event: HeldEvent | null = picked !== undefined ? picked : start && (loaded.data ?? start);
  return { event, pick, changed: picked !== undefined, loading: picked === undefined && mayOpen && loaded.loading };
}
