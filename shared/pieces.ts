import { z } from "zod";

// Food planned in pieces, e.g. passed coconut shrimp at 2 per guest. A recipe or
// menu item has a recommended number per guest, and an event's menu line works its
// pieces out from it. Pieces are only what the line says to make: scaling,
// ingredient needs, costs and prices stay on the line's servings.
export const MAX_PIECES_PER_GUEST = 50;
const perGuestProblem = `Pieces per Guest: enter a number above 0 and up to ${MAX_PIECES_PER_GUEST}, with up to two decimals.`;
const twoDecimals = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;
export const piecesPerGuestSchema = z.number(perGuestProblem).finite(perGuestProblem).positive(perGuestProblem)
  .max(MAX_PIECES_PER_GUEST, perGuestProblem).refine(twoDecimals, perGuestProblem);

// The field as typed: empty is no number.
export const piecesPerGuestOf = (typed: string) => (typed.trim() === "" ? null : Number(typed));
export const piecesPerGuestProblem = (typed: string): string | null =>
  piecesPerGuestSchema.nullable().safeParse(piecesPerGuestOf(typed)).success ? null : perGuestProblem;

export const typedPiecesSchema = z.number().int("Enter a whole number of pieces.").min(0, "Enter 0 or more pieces.").max(1_000_000);

// A menu line's pieces, on an item that has a number per guest.
export const linePiecesSchema = z.object({
  perGuest: z.number(),
  // For the event's guests; null without a guest count.
  recommended: z.number().int().nullable(),
  // Typed over the recommended number for this event.
  typed: z.number().int().nullable(),
});
export type LinePieces = z.infer<typeof linePiecesSchema>;

export type PiecesPlan = {
  guests: number | null;
  // The line's planned servings, and the guests there were when they were set.
  servings: number | null;
  plannedGuests: number | null;
  typed: number | null;
};

// Guests × pieces per guest, rounded up to a whole piece. A line planned for fewer
// servings than there were guests feeds only that many, so its servings take the
// guests' place; one planned for everyone follows the guest count.
export function linePieces(perGuest: number | null, plan: PiecesPlan): LinePieces | null {
  if (perGuest === null) return null;
  const { guests, servings } = plan;
  const fewer = guests !== null && servings !== null && servings < (plan.plannedGuests ?? guests);
  const eating = fewer ? Math.min(servings, guests) : guests;
  return {
    perGuest,
    // 1.1 × 10 is 11.000000000000002: rounded first, so it stays 11.
    recommended: eating === null ? null : Math.ceil(Math.round(eating * perGuest * 1_000_000) / 1_000_000),
    typed: plan.typed,
  };
}

export const piecesCount = (count: number) => `${count.toLocaleString("en-US")} ${count === 1 ? "piece" : "pieces"}`;
// "200 pieces", or "2 per guest" while there is no guest count.
export function piecesText(pieces: LinePieces): string {
  const count = pieces.typed ?? pieces.recommended;
  return count === null ? `${pieces.perGuest} per guest` : piecesCount(count);
}
