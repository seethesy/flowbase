import { formatPhone } from "../../../shared/phone";
import type { BeoContact } from "../../../shared/beo";

// The printable BEO's wording, shared by the print view and its Word
// export so both say the same.
export const qty = (quantity: number | null, tbd: boolean) => (tbd || quantity === null ? "TBD" : quantity);
export const box = (ticked: boolean) => (ticked ? "☑" : "☐");
// "*GF", "**nut allergy" style marks after a menu or drink line, as the team writes them.
export const marks = (line: { dietaryTags: string[]; allergens: string[]; notes: string }) =>
  [line.notes, ...line.dietaryTags.map((tag) => `*${tag}`), ...line.allergens.map((allergen) => `**${allergen} allergy`)]
    .filter(Boolean)
    .join(", ");
export const contactLine = (contact: BeoContact, hidden: boolean) => {
  const details = [formatPhone(contact.phone), contact.email].filter(Boolean).join(" · ");
  return `${contact.name} (${contact.role})${!hidden && details ? ` · ${details}` : ""}`;
};
