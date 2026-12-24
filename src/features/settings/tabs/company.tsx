import { paymentMethods, paymentMethodLabels } from "../../../../shared/payments";
import { useEffect, useState, type FormEvent } from "react";
import { invoiceEmailFields } from "../../../../shared/invoice-email";
import { companyProfileSchema, MAX_LOGO_LENGTH, type CompanyProfile } from "../../../../shared/settings";
import { settingsApi, useBusinessSettings } from "../../../services/settings";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { Button, FormField, Section, UnsavedLeaveGuard, UploadField } from "../../../components/shared";
import { T } from "../../../app/copy";
import { DefaultsCard, SmsSettingsCard } from "./defaults";
import { messageOf, SaveMessages, useSaveState } from "./common";
import { SettingsFields, type SettingsField } from "../settings-fields";
import { LayoutRow } from "../../../app/live-edit/layout-row";
import { SubTabs } from "./sub-tabs";

// Company settings › Company (Admin): three sub-tabs, each its own page
// layout with one Save: Company (the profile), Defaults and SMS. Leaving one
// with unsaved changes asks first. The Admin's own notifications are in My
// settings, as everyone's are.
export function CompanyTab() {
  return <SubTabs copyKey="settings.company" tabs={[
    { tab: "company", name: "Company", page: <PageGrid pageKey="settings.company">
      <Block id="company" name="Company" h={14}><CompanySettings /></Block>
    </PageGrid> },
    { tab: "defaults", name: "Defaults", page: <PageGrid pageKey="settings.defaults">
      <Block id="defaults" name="Defaults" h={16}><DefaultsCard /></Block>
    </PageGrid> },
    { tab: "sms", name: "SMS", page: <PageGrid pageKey="settings.sms">
      <Block id="sms-settings" name="SMS settings" h={10}><SmsSettingsCard /></Block>
    </PageGrid> },
  ]} />;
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

function CompanySettings() {
  const settings = useBusinessSettings();
  const [draft, setDraft] = useState<CompanyProfile>(settings.company);
  useEffect(() => setDraft(settings.company), [settings.company]);
  const save = useSaveState();
  // Shown under the CRM Name field, not at the top of the form.
  const [crmNameError, setCrmNameError] = useState("");
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings.company);
  const set = <K extends keyof CompanyProfile>(key: K, value: CompanyProfile[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = companyProfileSchema.safeParse(draft);
    const issues = parsed.error?.issues ?? [];
    setCrmNameError(issues.find((issue) => issue.path[0] === "crmName")?.message ?? "");
    if (!parsed.success) return save.fail(issues.find((issue) => issue.path[0] !== "crmName")?.message ?? "");
    await save.run(() => settingsApi.saveCompany(parsed.data), "Company profile saved.");
  };
  const fields: SettingsField[] = [
    { id: "company-name", content: <FormField label={<T id="settings.company-settings.company-name">Company Name *</T>}>
      <input value={draft.name} maxLength={200} onChange={(e) => set("name", e.target.value)} />
    </FormField> },
    // What the CRM calls itself. A saved field grid made without it still shows it.
    { id: "crm-name", always: true, content: <div>
      <FormField label={<T id="settings.company-settings.crm-name">CRM Name *</T>}>
        <input value={draft.crmName} aria-required="true" aria-invalid={crmNameError ? true : undefined}
          aria-describedby={crmNameError ? "crm-name-error" : undefined}
          onChange={(e) => { set("crmName", e.target.value); setCrmNameError(""); }} />
      </FormField>
      {crmNameError && <p className="add-field__error" id="crm-name-error" role="alert">{crmNameError}</p>}
    </div> },
    { id: "website", content: <FormField label={<T id="settings.company-settings.website">Website</T>}>
      <input value={draft.website} maxLength={200} onChange={(e) => set("website", e.target.value)} />
    </FormField> },
    { id: "sales-contact", content: <FormField label={<T id="settings.company-settings.sales-contact">Sales Contact</T>} hint={<T id="settings.company-settings.e-g-sales-sales-phone">e.g. Sales · sales@… · phone</T>}>
      <textarea rows={2} value={draft.salesContact} maxLength={500} onChange={(e) => set("salesContact", e.target.value)} />
    </FormField> },
    { id: "invoice-address", content: <FormField label={<T id="settings.company-settings.address">Company Address</T>}><textarea value={draft.address} onChange={(e) => set("address", e.target.value)} /></FormField> },
    { id: "company-email", content: <FormField label={<T id="settings.company-settings.company-email">Email</T>}>
      <input type="email" value={draft.email} maxLength={254} onChange={(e) => set("email", e.target.value)} />
    </FormField> },
    { id: "company-phone", content: <FormField label={<T id="settings.company-settings.company-phone">Phone</T>}>
      <input type="tel" value={draft.phone} maxLength={50} onChange={(e) => set("phone", e.target.value)} />
    </FormField> },
    { id: "invoice-payment-text", content: <div className="invoice-payment-settings"><h3><T id="settings.company-settings.invoices">Invoices</T></h3>
      {paymentMethods.map((method) => <FormField key={method} label={paymentMethodLabels[method]}><textarea value={draft.invoicePaymentText[method]} onChange={(e) => set("invoicePaymentText", { ...draft.invoicePaymentText, [method]: e.target.value })} maxLength={4000} /></FormField>)}
    </div> },
    { id: "invoice-email", content: <div className="invoice-email-settings">
      <FormField label={<T id="settings.company-settings.invoice-email-subject">Invoice Email Subject</T>}>
        <input value={draft.invoiceEmail.subject} maxLength={200} onChange={(e) => set("invoiceEmail", { ...draft.invoiceEmail, subject: e.target.value })} />
      </FormField>
      <FormField label={<T id="settings.company-settings.invoice-email-message">Invoice Email Message</T>}
        hint={<T id="settings.company-settings.invoice-email-fields" values={{ fields: invoiceEmailFields.map((field) => `{${field}}`).join(", ") }}>{"Filled in from the invoice: {fields}"}</T>}>
        <textarea rows={7} value={draft.invoiceEmail.body} maxLength={8000} onChange={(e) => set("invoiceEmail", { ...draft.invoiceEmail, body: e.target.value })} />
      </FormField>
      <FormField label={<T id="settings.company-settings.invoice-email-cc">Copy Every Emailed Invoice to</T>}
        hint={<T id="settings.company-settings.invoice-email-cc-hint">The event's salesperson always gets a copy.</T>}>
        <input type="email" value={draft.invoiceEmail.cc} maxLength={254} onChange={(e) => set("invoiceEmail", { ...draft.invoiceEmail, cc: e.target.value })} />
      </FormField>
    </div> },
    { id: "invoice-due-days", content: <FormField label={<T id="settings.company-settings.invoice-due-days">Days to Pay a Card Invoice</T>}
      hint={<T id="settings.company-settings.invoice-due-days-hint">Square shows this due date to the client.</T>}>
      <input type="number" min={0} max={365} step={1} value={Number.isNaN(draft.invoiceDueDays) ? "" : draft.invoiceDueDays} onChange={(e) => set("invoiceDueDays", e.target.valueAsNumber)} />
    </FormField> },
    { id: "logo", content: <><UploadField heading={<T id="settings.company-settings.logo">Logo</T>} label="Logo"
      hint={<T id="settings.company-settings.png-jpeg-or-webp-resized">PNG, JPEG or WebP; resized before saving.</T>}
      accept="image/png,image/jpeg,image/webp" onFiles={([file]) => {
        if (!file) return;
        resizeLogo(file).then((logo) => set("logo", logo), (error) => save.fail(messageOf(error)));
      }} />
      {draft.logo && <div className="settings-logo">
        <img src={draft.logo} alt="Logo preview" />
        <LayoutRow rowKey="company.logo-actions"><Button type="button" variant="outline" onClick={() => set("logo", null)}>
          <T id="settings.company-settings.remove-logo">Remove Logo</T>
        </Button></LayoutRow>
      </div>}</> },
  ];
  return (
    <Section title={<T id="settings.company-settings.company-profile">Company Profile</T>} collapsible>
      <LayoutRow rowKey="company.hint"><p className="settings-hint"><T id="settings.company-settings.shown-at-the-top-of">Shown at the top of printed documents.</T></p></LayoutRow>
      <form className="settings-form" noValidate onSubmit={(e) => void submit(e)}>
        {dirty && <UnsavedLeaveGuard dirty />}
        <SaveMessages error={save.error} notice={save.notice} />
        <SettingsFields cardKey="company" fields={fields}>
          <div className="form-grid">{fields[0].content}{fields[1].content}</div>
          {fields.slice(2).map((field) => <div key={field.id}>{field.content}</div>)}
        </SettingsFields>
        <div className="form-actions">
          <LayoutRow rowKey="company.actions"><Button shortcut="save" type="submit" disabled={save.busy}>
            <T id="settings.company-settings.save-company-profile">Save Company Profile</T>
          </Button></LayoutRow>
        </div>
      </form>
    </Section>
  );
}
