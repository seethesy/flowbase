import { useEffect, useRef, useState, type FormEvent } from "react";
import { companyProfileSchema, type CompanyProfile } from "../../../shared/settings";
import { settingsApi, useBusinessSettings } from "../../services/settings";
import { useSaveState } from "./tabs/common";

// Company settings › Company's cards edit one settings document through PUT
// /api/settings/company. Each owns some of its fields and saves only those, onto
// the latest saved profile, so one card's save never saves, wipes or overwrites
// another's.
export const companyCards = {
  profile: ["name", "crmName", "website", "salesContact", "logo", "address", "email", "phone"],
  invoices: ["invoicePaymentText", "invoiceEmail", "invoiceDueDays"],
} as const satisfies Record<string, readonly (keyof CompanyProfile)[]>;
export type CompanyCard = keyof typeof companyCards;
type Errors = Partial<Record<keyof CompanyProfile, string>>;

const own = (card: CompanyCard, values: CompanyProfile) => JSON.stringify(companyCards[card].map((key) => values[key]));
const withOwn = (latest: CompanyProfile, card: CompanyCard, values: CompanyProfile): CompanyProfile =>
  ({ ...latest, ...Object.fromEntries(companyCards[card].map((key) => [key, values[key]])) });

// A card's draft of the profile. It follows what is saved while the card has no
// unsaved edits of its own. `named`: the fields that show their own error, in
// `errors`; any other problem shows beside Save.
export function useCompanyCard(card: CompanyCard, named: readonly (keyof CompanyProfile)[] = []) {
  const saved = useBusinessSettings().company;
  const [draft, setDraft] = useState(saved);
  const [errors, setErrors] = useState<Errors>({});
  const shown = useRef(saved);
  useEffect(() => {
    const before = shown.current;
    shown.current = saved;
    if (own(card, before) !== own(card, saved))
      setDraft((current) => own(card, current) === own(card, before) ? saved : current);
  }, [card, saved]);
  const save = useSaveState();
  const set = <K extends keyof CompanyProfile>(key: K, value: CompanyProfile[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setErrors((current) => current[key] ? { ...current, [key]: undefined } : current);
  };
  const submit = (event: FormEvent, notice: string) => {
    event.preventDefault();
    const issues = companyProfileSchema.safeParse(withOwn(saved, card, draft)).error?.issues ?? [];
    const keyOf = (issue: (typeof issues)[number]) => issue.path[0] as keyof CompanyProfile;
    setErrors(Object.fromEntries(issues.filter((issue) => named.includes(keyOf(issue))).map((issue) => [keyOf(issue), issue.message])));
    if (issues.length) return save.fail(issues.find((issue) => !named.includes(keyOf(issue)))?.message ?? "");
    void save.run(async () => {
      const latest = (await settingsApi.load()).company;
      const stored = await settingsApi.saveCompany(companyProfileSchema.parse(withOwn(latest, card, draft)));
      // What was typed reads as it was saved, unless the person typed on.
      setDraft((current) => own(card, current) === own(card, draft) ? stored : current);
    }, notice);
  };
  return { draft, set, errors, save, submit, dirty: own(card, draft) !== own(card, saved) };
}
