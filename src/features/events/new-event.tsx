import { useState } from "react";
import { useNavigate } from "../../app/use-navigate";
import { Button } from "../../components/shared";
import { Allowed } from "../../app/permissions";
import { T } from "../../app/copy";
import { EventForm } from "./event-form";

// New event on Events › Overview. An event made here has no lead and starts
// at Confirmed: the form asks for the client and no status, and the new
// event opens.
export function NewEventButton() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  return (
    <Allowed action="events.write">
      <Button data-guide="events.new-event" onClick={() => setOpen(true)}><T id="events-screen.calendar.new-event">New Event</T></Button>
      {open && <EventForm onClose={() => setOpen(false)} onSaved={(event) => navigate(`/events/${event.id}`)} />}
    </Allowed>
  );
}
