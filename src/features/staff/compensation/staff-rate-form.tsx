import { useState } from "react";
import { staffRateInputSchema, type PositionPay } from "../../../../shared/pay-rates";
import { dollarsToCents } from "../../../../shared/payments";
import { payTypeLabels, payTypes, payTypeSchema, type PayType } from "../../../../shared/staff-pay";
import { T, useCopy } from "../../../app/copy";
import { useResource } from "../../../app/useResource";
import { AddField, created, FormDrawer, MissingBanner, RequiredGroup, RequiredStatus, useRequiredFields } from "../../../components/shared";
import { BAD_AMOUNT } from "../../../components/shared/amount-box";
import { Dropdown } from "../../../components/ui/Dropdown";
import { paySettingsApi } from "../../../services/pay-settings";
import { staffApi } from "../../../services/staff";
import { ALL_POSITIONS, positionOptions } from "./use-pay-rates";

// Add a Rate: someone of the directory, with or without an account, the way
// they are paid, the position it is for and the amount.
export function StaffRateForm({ positions, onClose, onSaved }: { positions: readonly PositionPay[]; onClose: () => void; onSaved: () => void }) {
  const staff = useResource(["staff"], () => staffApi.list(), { reference: true });
  const people = (staff.data ?? []).filter((member) => member.active);
  const [userId, setUserId] = useState("");
  const [payType, setPayType] = useState<PayType>("hourly");
  const [position, setPosition] = useState(ALL_POSITIONS);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const rateCents = dollarsToCents(amount);
  const required = useRequiredFields({ name: Boolean(userId), rate: Boolean(amount.trim()) });
  const label = {
    name: useCopy("settings.compensation.rate-form.name", "Name"),
    choose: useCopy("settings.compensation.rate-form.choose-name", "Choose a Person"),
    payType: useCopy("settings.compensation.rate-form.pay-type", "Pay Type"),
    position: useCopy("settings.compensation.rate-form.position", "Position"),
    all: useCopy("settings.compensation.all-positions", "All Positions"),
  };
  const badAmount = Boolean(amount.trim()) && (rateCents === null || rateCents < 0);
  const save = async () => {
    setError("");
    if (!required.attempt()) return;
    if (badAmount) return setError(BAD_AMOUNT);
    const input = staffRateInputSchema.safeParse({
      userId, payType, positionId: payType === "salary" || position === ALL_POSITIONS ? null : position, rateCents,
    });
    if (!input.success) return setError(input.error.issues[0].message);
    try {
      const rate = await paySettingsApi.addRate(input.data);
      return created({ lead: <T id="settings.compensation.rate-form.added">Rate added</T>, name: rate.staffName, id: rate.id, done: onSaved });
    } catch (e) { setError((e as Error).message); }
  };
  return <FormDrawer add onClose={onClose} onSubmit={save} error={error || staff.error}
    title={<T id="settings.compensation.rate-form.title">New Pay Rate</T>}
    titleHint={<T id="settings.compensation.rate-form.hint">Counts from today, before the company's rate for the position.</T>}
    footerNote={<RequiredStatus missing={required.missing.length} tried={required.tried} />}
    saveLabel={<T id="settings.compensation.add-rate">Add a Rate</T>}
    cancelLabel={<T id="settings.compensation.rate-form.cancel">Cancel</T>}>
    {required.tried && <MissingBanner count={required.missing.length} />}
    <RequiredGroup>
      <AddField label={label.name} required error={required.shows("name") ? <T id="settings.compensation.rate-form.name-missing">Choose who this rate is for.</T> : undefined}>
        <Dropdown aria-label={label.name} required searchable value={userId} placeholder={label.choose} aria-invalid={required.shows("name") || undefined}
          options={people.map((member) => ({ value: member.id, label: member.name, text: member.name }))} onValueChange={setUserId} />
      </AddField>
      <AddField label={label.payType}>
        <Dropdown aria-label={label.payType} value={payType} onValueChange={(value) => setPayType(payTypeSchema.parse(value))}
          options={payTypes.map((value) => ({ value, label: payTypeLabels[value] }))} />
      </AddField>
      <AddField label={label.position} hint={payType === "salary" ? <T id="settings.compensation.rate-form.salary">A salary covers every position.</T> : undefined}>
        <Dropdown aria-label={label.position} disabled={payType === "salary"} value={payType === "salary" ? ALL_POSITIONS : position}
          options={positionOptions(positions, label.all)} onValueChange={setPosition} />
      </AddField>
      <AddField label={<T id="settings.compensation.rate-form.rate">Own Pay Rate ($)</T>} htmlFor="new-rate-amount" required errorId="new-rate-amount-error"
        error={required.shows("rate") ? <T id="settings.compensation.rate-form.rate-missing">Enter the rate.</T> : undefined}>
        <input id="new-rate-amount" inputMode="decimal" value={amount} aria-required="true" aria-invalid={required.shows("rate") || undefined}
          aria-describedby={required.shows("rate") ? "new-rate-amount-error" : undefined} onChange={(event) => setAmount(event.target.value)} />
      </AddField>
    </RequiredGroup>
  </FormDrawer>;
}
