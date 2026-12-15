import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../../components/shared";
import { Allowed } from "../../app/permissions";
import { T } from "../../app/copy";
import { EventForm } from "./event-form";

// New event on Events › Overview. A lead and its event are one record,
// so there is no lead to pick: the event form asks for the client,
// and the new record opens.
export function NewEventButton() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  return (
    <Allowed action="events.write">
      <Button data-guide="events.new-event" onClick={() => setOpen(true)}><T id="events-screen.calendar.new-event">New event</T></Button>
      {open && <EventForm onClose={() => setOpen(false)} onSaved={(event) => navigate(`/events/${event.id}`)} />}
    </Allowed>
  );
}
