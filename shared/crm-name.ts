import { z } from "zod";

// What the CRM calls itself: the CRM Name in Company settings › Company. It is
// not the company's name, which stays the business name on documents.
//
// This is the one place that knows the name's words. Wording names it with the
// {crmName} placeholder, which every <T>, <Plural> and useCopy fills in (also in
// wording an Admin rewrote). Everything else asks for the current name:
// useCrmName/currentCrmName on a screen (src/app/crm-name.ts) and loadCrmName on
// the Worker (worker/records/settings/crm-name.ts). A test refuses the name
// written out anywhere else.

// A new database's name, until an Admin changes it.
export const DEFAULT_CRM_NAME = "Flowbase";
// The name in the static files (the first paint and the public pages), and what a
// screen shows when the name can't be read.
export const STATIC_CRM_NAME = "Ace CRM";
export const CRM_NAME_MAX = 40;
export const CRM_NAME_PLACEHOLDER = "crmName";

// One line of text: it goes into email headers, page titles and calendar names.
export const crmNameSchema = z
  .string()
  .trim()
  .min(1, "Enter the CRM name.")
  .max(CRM_NAME_MAX, `Use ${CRM_NAME_MAX} characters or fewer for the CRM name.`)
  .refine((name) => !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(name), "Keep the CRM name on one line.");

// A text with the CRM's name in place of its {crmName}.
export const withCrmName = (text: string, name: string) => text.replaceAll(`{${CRM_NAME_PLACEHOLDER}}`, () => name);

// An email's sender: the CRM's name with the address of `from`, which may carry a
// display name of its own. The name is quoted when it holds a character that
// means something in an address header, and never brings a line break into it.
export function senderAddress(from: string, name: string): string {
  const address = /<([^<>]+)>\s*$/.exec(from)?.[1].trim() ?? from.trim();
  const plain = name.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim();
  if (!plain) return address;
  const shown = /[()<>[\]:;@\\,."]/.test(plain) ? `"${plain.replace(/["\\]/g, "\\$&")}"` : plain;
  return `${shown} <${address}>`;
}
