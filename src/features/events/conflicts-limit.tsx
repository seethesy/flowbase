import { ListLimit } from "../../components/shared";
import { T } from "../../app/copy";

// Under the conflicts of an event and of a rental item, which stop at 200.
export const ConflictsLimit = ({ more }: { more: boolean | undefined }) => (
  <ListLimit more={more}><T id="event-planning.conflicts-limit">Only the 200 newest conflicts are listed.</T></ListLimit>
);
