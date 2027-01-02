import { useId, useRef } from "react";
import { ImageIcon, Upload } from "lucide-react";
import { paymentMethods, paymentMethodLabels } from "../../../../shared/payments";
import { invoiceEmailFields } from "../../../../shared/invoice-email";
import { MAX_LOGO_LENGTH } from "../../../../shared/settings";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { AddField, Button, FormField, HintTip, Section } from "../../../components/shared";
import { T } from "../../../app/copy";
import { DefaultsCards } from "./defaults";
import { TextTypesCard } from "./text-messages";
import { messageOf } from "./common";
import { SettingsForm, UnitField } from "../settings-form";
import { SettingsFieldBox, SettingsFields } from "../settings-fields";
import { LayoutRow } from "../../../app/live-edit/layout-row";
import { useCompanyCard } from "../use-company-card";

// Company settings › Company: the company's profile and its invoices, the
// defaults and which notifications also go out as texts, each its own page
// layout. Every card has its own Save; leaving a page with unsaved changes asks
// first. Templates, the fourth sub-tab, is templates.tsx.
export function CompanyProfileTab() {
  return <PageGrid pageKey="settings.company">
    <Block id="company" name="Company" h={14}><div className="settings-cards settings-cards--column"><CompanyProfileCard /><InvoicesCard /></div></Block>
  </PageGrid>;
}

export function DefaultsTab() {
  return <PageGrid pageKey="settings.defaults">
    <Block id="defaults" name="Defaults" h={16}><DefaultsCards /></Block>
  </PageGrid>;
}

export function TextMessagesTab() {
  return <PageGrid pageKey="settings.sms">
    <Block id="sms-settings" name="SMS Settings" h={10}><TextTypesCard /></Block>
  </PageGrid>;
}

// Reads an image file, scales it to fit 600 × 240 and re-encodes it, so only a
// small PNG (or JPEG, when that's smaller) is stored.
async function resizeLogo(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 600 / image.width, 240 / image.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL("image/png");
    if (png.length <= MAX_LOGO_LENGTH) return png;
    const jpeg = canvas.toDataURL("image/jpeg", 0.85);
    if (jpeg.length <= MAX_LOGO_LENGTH) return jpeg;
    throw new Error("This logo is too detailed to store. Try a simpler image.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function CompanyProfileCard() {
  const { draft, set, errors, save, submit, dirty } = useCompanyCard("profile", ["name", "crmName"]);
  const id = useId();
  const named = (key: "name" | "crmName") => ({
    id: `${id}-${key}`, "aria-required": true, "aria-invalid": errors[key] ? true : undefined,
    "aria-describedby": errors[key] ? `${id}-${key}-error` : undefined,
  });
  const errorOf = (key: "name" | "crmName") => errors[key] && <span role="alert">{errors[key]}</span>;
  return <Section title={<T id="settings.company-settings.company-profile">Company Profile</T>} collapsible
    hint={<T id="settings.company-settings.shown-at-the-top-of">Shown at the top of printed documents.</T>}>
    <SettingsForm name="Company Profile" rowKey="company" save={save} dirty={dirty} onSubmit={(event) => submit(event, "Company profile saved.")}
      saveLabel={<T id="settings.company-settings.save-company-profile">Save</T>}>
      <SettingsFields cardKey="company"><div className="settings-profile">
        <div className="settings-grid">
          <SettingsFieldBox id="company-name"><AddField label={<T id="settings.company-settings.company-name">Company Name</T>} required
            htmlFor={`${id}-name`} error={errorOf("name")} errorId={`${id}-name-error`}>
            <input {...named("name")} value={draft.name} maxLength={200} onChange={(event) => set("name", event.target.value)} />
          </AddField></SettingsFieldBox>
          {/* What the CRM calls itself. A saved field grid made without it still shows it. */}
          <SettingsFieldBox id="crm-name" always><AddField label={<T id="settings.company-settings.crm-name">CRM Name</T>} required
            htmlFor={`${id}-crmName`} error={errorOf("crmName")} errorId={`${id}-crmName-error`}
            hint={<T id="settings.company-settings.crm-name-hint">What this CRM calls itself, apart from the company's name.</T>}>
            <input {...named("crmName")} value={draft.crmName} onChange={(event) => set("crmName", event.target.value)} />
          </AddField></SettingsFieldBox>
          <SettingsFieldBox id="website"><FormField label={<T id="settings.company-settings.website">Website</T>}>
            <input value={draft.website} maxLength={200} onChange={(event) => set("website", event.target.value)} />
          </FormField></SettingsFieldBox>
          <SettingsFieldBox id="company-email"><FormField label={<T id="settings.company-settings.company-email">Email</T>}>
            <input type="email" value={draft.email} maxLength={254} onChange={(event) => set("email", event.target.value)} />
          </FormField></SettingsFieldBox>
          <SettingsFieldBox id="company-phone"><FormField label={<T id="settings.company-settings.company-phone">Phone</T>}>
            <input type="tel" value={draft.phone} maxLength={50} onChange={(event) => set("phone", event.target.value)} />
          </FormField></SettingsFieldBox>
          <SettingsFieldBox id="sales-contact"><FormField label={<T id="settings.company-settings.sales-contact">Sales Contact</T>}
            hint={<T id="settings.company-settings.e-g-sales-sales-phone">e.g. Sales · sales@… · phone</T>}>
            <textarea rows={2} value={draft.salesContact} maxLength={500} onChange={(event) => set("salesContact", event.target.value)} />
          </FormField></SettingsFieldBox>
          <SettingsFieldBox id="invoice-address"><FormField label={<T id="settings.company-settings.address">Company Address</T>}>
            <textarea rows={3} value={draft.address} onChange={(event) => set("address", event.target.value)} />
          </FormField></SettingsFieldBox>
        </div>
        <SettingsFieldBox id="logo"><LogoField logo={draft.logo} onChange={(logo) => set("logo", logo)} onError={save.fail} /></SettingsFieldBox>
      </div></SettingsFields>
    </SettingsForm>
  </Section>;
}

function LogoField({ logo, onChange, onError }: { logo: string | null; onChange: (logo: string | null) => void; onError: (message: string) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const id = useId();
  return <div className="settings-logo" role="group" aria-labelledby={id}>
    <span className="settings-logo__label"><span className="field-label" id={id}><T id="settings.company-settings.logo">Logo</T></span>
      <HintTip field="Logo"><T id="settings.company-settings.png-jpeg-or-webp-resized">PNG, JPEG or WebP; resized before saving.</T></HintTip></span>
    <div className="settings-logo__preview">{logo ? <img src={logo} alt="Logo preview" /> : <ImageIcon size={24} aria-hidden="true" />}</div>
    <div className="settings-actions"><LayoutRow rowKey="company.logo-actions">
      <Button type="button" variant="outline" aria-label="Upload Logo" onClick={() => file.current?.click()}>
        <Upload size={16} aria-hidden="true" /><T id="settings.company-settings.upload-logo">Upload</T>
      </Button>
      {logo && <Button type="button" variant="outline" aria-label="Remove Logo" onClick={() => onChange(null)}>
        <T id="settings.company-settings.remove-logo">Remove</T>
      </Button>}
    </LayoutRow></div>
    <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp" aria-label="Logo File" onChange={(event) => {
      const [picked] = event.target.files ?? [];
      // The same file can be chosen again.
      event.target.value = "";
      if (picked) resizeLogo(picked).then(onChange, (error) => onError(messageOf(error)));
    }} />
  </div>;
}

// What an invoice and its email say, and how long a card payment may take.
function InvoicesCard() {
  const { draft, set, save, submit, dirty } = useCompanyCard("invoices");
  const email = draft.invoiceEmail;
  return <Section title={<T id="settings.company-settings.invoices">Invoices</T>} collapsible>
    <SettingsForm name="Invoices" rowKey="invoices" save={save} dirty={dirty} onSubmit={(event) => submit(event, "Invoice settings saved.")}>
      <SettingsFields cardKey="invoices">
        <SettingsFieldBox id="invoice-payment-text"><fieldset className="settings-group invoice-payment-settings">
          <legend><span className="settings-group__label"><span className="field-label"><T id="settings.company-settings.payment-instructions">Payment Instructions</T></span>
            <HintTip field="Payment Instructions"><T id="settings.company-settings.payment-instructions-hint">Printed on invoices beside each way to pay. Leave one empty to leave it off.</T></HintTip></span></legend>
          <div className="settings-grid">{paymentMethods.map((method) => <FormField key={method} label={paymentMethodLabels[method]}>
            <textarea rows={2} maxLength={4000} value={draft.invoicePaymentText[method]}
              onChange={(event) => set("invoicePaymentText", { ...draft.invoicePaymentText, [method]: event.target.value })} />
          </FormField>)}</div>
        </fieldset></SettingsFieldBox>
        <SettingsFieldBox id="invoice-email"><div className="settings-grid invoice-email-settings">
          <FormField label={<T id="settings.company-settings.invoice-email-subject">Invoice Email Subject</T>}>
            <input value={email.subject} maxLength={200} onChange={(event) => set("invoiceEmail", { ...email, subject: event.target.value })} />
          </FormField>
          <FormField label={<T id="settings.company-settings.invoice-email-cc">Copy Every Emailed Invoice to</T>}
            hint={<T id="settings.company-settings.invoice-email-cc-hint">The event's salesperson always gets a copy.</T>}>
            <input type="email" value={email.cc} maxLength={254} onChange={(event) => set("invoiceEmail", { ...email, cc: event.target.value })} />
          </FormField>
          <div className="settings-grid__wide"><FormField label={<T id="settings.company-settings.invoice-email-message">Invoice Email Message</T>}
            hint={<T id="settings.company-settings.invoice-email-fields" values={{ fields: invoiceEmailFields.map((field) => `{${field}}`).join(", ") }}>{"Filled in from the invoice: {fields}"}</T>}>
            <textarea rows={7} value={email.body} maxLength={8000} onChange={(event) => set("invoiceEmail", { ...email, body: event.target.value })} />
          </FormField></div>
        </div></SettingsFieldBox>
        <SettingsFieldBox id="invoice-due-days"><UnitField value={Number.isNaN(draft.invoiceDueDays) ? "" : String(draft.invoiceDueDays)} max={365}
          onChange={(value) => set("invoiceDueDays", value === "" ? NaN : Number(value))} unit={<T id="settings.default-settings.unit-days">days</T>}
          label={<T id="settings.company-settings.invoice-due-days">Days to Pay a Card Invoice</T>}
          hint={<T id="settings.company-settings.invoice-due-days-hint">Square shows this due date to the client.</T>} /></SettingsFieldBox>
      </SettingsFields>
    </SettingsForm>
  </Section>;
}
