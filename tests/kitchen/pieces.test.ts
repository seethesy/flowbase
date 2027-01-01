import { describe, expect, it } from "vitest";
import { beoFields } from "../../shared/beo";
import { beoFoodLine } from "../../shared/beo-model";
import { baseBeoContent } from "../../shared/document-template";
import { parseRecipeRow, recipeRows } from "../../shared/import-recipes";
import { linePieces, piecesPerGuestProblem, piecesText, type PiecesPlan } from "../../shared/pieces";
import { recipeInputSchema } from "../../shared/recipes";
import { sampleBeo } from "../../src/features/documents/render/sample-beo";

// Food planned in pieces: how many an event needs, and what a line then says.
const said = (perGuest: number, plan: Partial<PiecesPlan>) =>
  piecesText(linePieces(perGuest, { guests: 100, servings: 100, plannedGuests: 100, typed: null, ...plan })!);

describe("a menu line's pieces", () => {
  it("are the guests times the pieces per guest, rounded up to a whole piece", () => {
    expect(said(2, {})).toBe("200 pieces");
    expect(said(1.5, { guests: 75, servings: 75, plannedGuests: 75 })).toBe("113 pieces");
    // No rounding up from the arithmetic itself.
    expect(said(1.1, { guests: 10, servings: 10, plannedGuests: 10 })).toBe("11 pieces");
    expect(said(0.5, { guests: 2, servings: 2, plannedGuests: 2 })).toBe("1 piece");
    expect(said(12, { guests: 100 })).toBe("1,200 pieces");
  });

  it("follow the guest count, and leave a typed number alone", () => {
    expect(said(2, { guests: 120 })).toBe("240 pieces");
    expect(said(2, { guests: 80 })).toBe("160 pieces");
    expect(said(2, { guests: 120, typed: 150 })).toBe("150 pieces");
    expect(linePieces(2, { guests: 120, servings: 100, plannedGuests: 100, typed: 150 })).toEqual({ perGuest: 2, recommended: 240, typed: 150 });
  });

  it("use the line's servings when it is planned for fewer than the guests", () => {
    expect(said(2, { servings: 60 })).toBe("120 pieces");
    // Still for sixty once more guests come, and never for more than there are.
    expect(said(2, { servings: 60, guests: 120 })).toBe("120 pieces");
    expect(said(2, { servings: 60, guests: 40 })).toBe("80 pieces");
    // Planned for more than the guests, or not planned yet: the guests count.
    expect(said(2, { servings: 130 })).toBe("200 pieces");
    expect(said(2, { servings: null })).toBe("200 pieces");
    // No guest count was known when it was planned.
    expect(said(2, { servings: 60, plannedGuests: null })).toBe("120 pieces");
  });

  it("say the number per guest while there is no guest count", () => {
    expect(said(2, { guests: null })).toBe("2 per guest");
    expect(said(1.5, { guests: null, servings: null, plannedGuests: null })).toBe("1.5 per guest");
  });

  it("aren't there on an item without a number", () => {
    expect(linePieces(null, { guests: 100, servings: 100, plannedGuests: 100, typed: 40 })).toBeNull();
  });
});

describe("Pieces Per Guest", () => {
  const message = "Pieces Per Guest: enter a number above 0 and up to 50, with up to two decimals.";
  const refused = (piecesPerGuest: number) => recipeInputSchema.safeParse({ name: "Synthetic shrimp", category: "Appetizers", piecesPerGuest }).error?.issues[0]?.message;

  it("is above 0 and up to 50, with up to two decimals", () => {
    for (const value of [0, -1, 51, 1.234]) {
      expect(refused(value)).toBe(message);
      expect(piecesPerGuestProblem(String(value))).toBe(message);
    }
    for (const value of ["", "0.01", "1.1", "2", "50"]) expect(piecesPerGuestProblem(value)).toBeNull();
    expect(refused(0.29)).toBeUndefined();
  });

  it("comes with a recipe import that has the column, and is refused there too", () => {
    const row = (values: Record<string, string>) => {
      const [ready] = recipeRows([{ rowNumber: 2, cells: [], values: { category: "Appetizers", name: "Synthetic shrimp", ...values } }]).rows;
      return parseRecipeRow(ready.values);
    };
    expect(row({ piecesPerGuest: "2.5" })).toMatchObject({ row: { piecesPerGuest: 2.5 } });
    // An empty cell, the export's dash and a file without the column.
    for (const values of [{ piecesPerGuest: " " }, { piecesPerGuest: "—" }, {} as Record<string, string>]) expect(row(values)).toMatchObject({ row: { piecesPerGuest: null } });
    expect(row({ piecesPerGuest: "51" })).toEqual({ errors: [message] });
  });
});

describe("a BEO's food line", () => {
  const line = { name: "Synthetic shrimp", quantity: 100, tbd: false, notes: "", dietaryTags: [], allergens: [] };
  const pieces = { perGuest: 2, recommended: 200, typed: null };

  it("prints the pieces in place of the servings", () => {
    expect(beoFoodLine(line)).toBe("Synthetic shrimp × 100");
    expect(beoFoodLine({ ...line, pieces })).toBe("Synthetic shrimp × 200 pieces");
  });

  it("has them in the change log", () => {
    const { content } = sampleBeo({ id: "00000000-0000-4000-8000-0000000000be", templateId: "00000000-0000-4000-8000-0000000000be", number: 1, content: baseBeoContent() }).document.beo!;
    const [course] = content!.foodSetup.courses;
    course.lines = [{ ...course.lines[0], ...line, pieces }];
    expect(beoFields(content!).some((field) => field.value.includes("Synthetic shrimp × 200 pieces"))).toBe(true);
  });
});
