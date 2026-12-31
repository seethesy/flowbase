import type { StaffMember } from "../../../shared/staff";
import { PhoneCard, StatusBadge, type CardShows } from "../../components/shared";
import { PersonAvatar } from "../../components/shared/person-avatar";
import { ContactLines } from "../common/record-facts";
import { shownPositions, statusLabel } from "./staff-labels";

// A person of the Staff Directory on a phone: their picture, name, status and
// positions, then the phone and email to tap. A press anywhere else opens the
// profile. A phone number this person may not see comes empty from the API.
export function StaffCard({ member, shows }: { member: StaffMember; shows: CardShows }) {
  const phone = shows("mobile") ? member.mobile : null;
  const email = shows("email") ? member.email : null;
  return (
    <PhoneCard picture={<PersonAvatar id={member.id} name={member.name} quiet />}
      title={member.name} href={`/staff/${member.id}`}
      badge={shows("status") && <StatusBadge status={statusLabel(member)} />}
      facts={[shows("positions") && shownPositions(member).join(", ")]}
      links={(phone || email) && <ContactLines phone={phone} email={email} />} />
  );
}
