import { useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { mayGiveRole, roleKeySchema } from "../../../shared/access";
import { staffPage } from "../../../shared/page-layout-defaults";
import { email as emailText } from "../../../shared/schema-primitives";
import type { StaffMember, StaffUpdate } from "../../../shared/staff";
import { userDeliverySchema, userSchema } from "../../../shared/users";
import { editsSchedule } from "../../../shared/visibility";
import { T, useCopy } from "../../app/copy";
import { FieldCard } from "../../app/live-edit/field-card";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { TrailBackLink } from "../../app/navigation-trail";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button, EmailText, ErrorText, InfoItem, Section } from "../../components/shared";
import { RecordPlaceholder } from "../../components/shared/record-placeholder";
import { CardEditActions } from "../../components/shared/card-edit";
import { PartlySaved, usePageEdit, type EditCheck, type PageEdit } from "../../components/shared/page-edit";
import { RecordHeaderActions, type MoreItems } from "../../components/shared/record-header";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { approvalsApi } from "../../services/approvals";
import { request } from "../../services/core";
import { messagesApi } from "../../services/messages";
import { refreshSkills, skillsApi } from "../../services/skills";
import { staffApi } from "../../services/staff";
import { roleLabel } from "../../services/users";
import { EmailSettings } from "../home/notification-settings";
import { NotesCard } from "../notes/notes-card";
import { ListCheckboxes } from "../common/list-fields";
import { dateTimeLabel } from "../inventory/inventory-labels";
import { AvailabilityCard } from "./availability";
import { CompletedTasksCard } from "./completed-tasks";
import { ProfileHeader, ProfileRole, ProfileStatusPill, profileStatusOf, profileStatusText, profileStatusTone } from "./profile-header";
import { heldSkillsOf, StaffSkills, type HeldSkill } from "./skills";
import { assignableRoles, hiddenLabel, mobileLabel, yesNoLabel, yesNoOptions, yesNoParse, yesNoValue } from "./staff-labels";
import "../settings/settings.css";
import "./staff.css";

// A person's profile: /staff/<id>, and their own on Settings › Profile. Each
// card the viewer may change has its own Edit (CardEditActions), one card at a
// time. Admin changes every card; the person their own phone, secondary email
// and work texts (Contact) and, through an approval, what proposals say about
// them; Staff directory write (staff.skills.write) the skills in Work; everyone
// else reads. Only their own has how the app reaches them (Notification
// Preferences), last on the page until an Admin moves it.
const { columns: staffColumns, heights } = staffPage;
const placeholderCards = [
  { id: "staff-facts", name: "Contact" },
  { id: "staff-positions", name: "Work" },
  { id: "staff-availability", name: "Availability" },
  { id: "completed-tasks", name: "Completed Tasks" },
  { id: "staff-notes", name: "Notes" },
  { id: "staff-proposal", name: "Shown on Proposals" },
].map((card) => ({ ...card, h: heights[card.id as keyof typeof heights] }));

export function StaffDetail() {
  const { id = "" } = useParams();
  return (
    <>
      <TrailBackLink to="/staff">
        <T id="staff.staff-detail.all-staff">← All Staff</T>
      </TrailBackLink>
      <StaffProfile id={id} />
    </>
  );
}

export function StaffProfile({ id, heading = true, onVisibleCards }: {
  id: string;
  // False on Settings › Profile, whose header has the person's name.
  heading?: boolean;
  // Told the ids of the cards the page shows this viewer.
  onVisibleCards?: (ids: string[]) => void;
}) {
  const permissions = usePermissions();
  const member = useResource(["staff", id], () => staffApi.get(id));
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const staffMore = useStaffMore();
  const manage = permissions.can("users.manage");
  const own = permissions.actor?.userId === id;
  if (member.error) return <ErrorText message={member.error} />;
  if (!member.data) return <RecordPlaceholder pageKey="staff.detail" columns={staffColumns} cards={placeholderCards} />;
  const data = member.data;
  const reload = async () => member.replace(await staffApi.get(data.id));
  return (
    <>
      {heading && (
        <ProfileHeader pageKey="staff.detail" id={data.id} name={data.name} own={own} manage={manage}
          titleAside={<>
            <ProfileRole role={data.role} />
            <StaffStatus member={data} manage={manage && !own} onChanged={reload} onError={setError} />
          </>}>
          <RecordHeaderActions more={staffMore(data, {
            message: !own && data.hasAccount && data.status === "active",
            account: manage && !own && data.hasAccount,
            onDone: async (message) => { setNotice(message); setError(""); await reload(); },
            onError: setError,
          })} />
        </ProfileHeader>
      )}
      <ErrorText message={error} />
      {notice && <p role="status">{notice}</p>}
      <ProfileCards key={data.id} member={data} manage={manage} own={own} onChanged={member.replace} onVisibleCards={onVisibleCards} />
    </>
  );
}

// The header's Status: Active or Inactive. An account is deactivated or
// reactivated (the Company settings › Staff actions); staff without an account
// change their own status. An invited person stays Invited until they sign in.
function StaffStatus({ member, manage, onChanged, onError }: {
  member: StaffMember; manage: boolean; onChanged: () => Promise<void>; onError: (message: string) => void;
}) {
  const status = profileStatusOf(member);
  if (!manage || status === "pending") return <ProfileStatusPill status={status} />;
  return <Dropdown variant="pill" aria-label="Status" value={status}
    pill={(value) => `status-pill status-pill--${profileStatusTone[value as keyof typeof profileStatusTone] ?? "neutral"}`}
    options={(["active", "deactivated"] as const).map((value) => ({ value, label: profileStatusText[value], text: value === "active" ? "Active" : "Inactive" }))}
    onValueChange={async (next) => {
      if (next === status) return;
      onError("");
      try {
        if (member.hasAccount) await request(userSchema, `/api/admin/users/${member.id}/${next === "active" ? "reactivate" : "deactivate"}`, "POST", {});
        else await staffApi.update(member.id, { status: next === "active" ? "active" : "deactivated" });
        await onChanged();
      } catch (cause) {
        onError((cause as Error).message);
      }
    }} />;
}

// The header's More: Message opens (or starts) the direct chat with this
// person; Resend invite for an invited account and Deactivate, last,
// for an active one, for whoever manages users.
function useStaffMore() {
  const navigate = useNavigate();
  const [opening, setOpening] = useState(false);
  const resendSent = useCopy("staff.more.invite-sent", "Invitation email sent.");
  const deactivated = useCopy("staff.more.deactivated", "Account deactivated.");
  const signInLinkSent = useCopy("staff.more.sign-in-link-sent", "They already have a sign-in. We sent them a sign-in link.");
  return (member: StaffMember, { message, account, onDone, onError }: {
    message: boolean; account: boolean; onDone: (message: string) => Promise<void>; onError: (message: string) => void;
  }): MoreItems => {
    const openChat = async () => {
      setOpening(true);
      try {
        const conversation = await messagesApi.openDirect(member.id);
        navigate(`/messages/${conversation.id}`);
      } catch (e) {
        onError((e as Error).message);
      } finally {
        setOpening(false);
      }
    };
    const act = async (action: "resend" | "deactivate") => {
      onError("");
      try {
        const sent = await request(userDeliverySchema, `/api/admin/users/${member.id}/${action}`, "POST", {});
        await onDone(sent.delivery === "sign_in_link" ? signInLinkSent : action === "resend" ? resendSent : deactivated);
      } catch (cause) {
        onError((cause as Error).message);
      }
    };
    return [
      message && { id: "message", kind: "navigate", text: "Message", label: <T id="staff.detail.message">Message</T>,
        disabled: opening, onSelect: openChat },
      account && member.status === "pending" && { id: "resend", text: "Resend Invite",
        label: <T id="staff.more.resend-invite">Resend Invite</T>, onSelect: () => act("resend") },
      account && member.status === "active" && { id: "deactivate", kind: "destructive", text: "Deactivate",
        label: <T id="staff.more.deactivate">Deactivate</T>, onSelect: () => act("deactivate") },
    ];
  };
}

// ---- What each card's Edit changes ------------------------------------------

type Who = { manage: boolean; own: boolean; writesSkills: boolean };
type ContactDraft = { name: string; mobile: string; secondaryEmail: string; address: string; smsConsent: boolean };
type WorkDraft = {
  role: string | null;
  positions: string[];
  drives: boolean | null;
  hasCar: boolean | null;
  // The held skills, for whoever may change them (else null).
  skills: HeldSkill[] | null;
};
type ProposalDraft = { proposalTitle: string; proposalBio: string };

const contactDraftOf = (member: StaffMember): ContactDraft => ({
  name: member.name,
  mobile: member.mobile ?? "",
  secondaryEmail: member.secondaryEmail ?? "",
  address: member.address ?? "",
  smsConsent: member.smsConsent,
});
const workDraftOf = (member: StaffMember, writesSkills: boolean): WorkDraft => ({
  role: member.role,
  positions: member.positions,
  drives: member.drives,
  hasCar: member.hasCar,
  skills: writesSkills ? heldSkillsOf(member) : null,
});
// A person edits what they last sent for approval, when that is still waiting.
const proposalDraftOf = (member: StaffMember, manage: boolean): ProposalDraft => {
  const { proposalTitle, proposalBio } = (!manage && member.proposalRequest) || member;
  return { proposalTitle, proposalBio };
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// An update's answer leaves out the change waiting for approval.
const updateMember = async (member: StaffMember, input: StaffUpdate): Promise<StaffMember> =>
  ({ ...(await staffApi.update(member.id, input)), proposalRequest: member.proposalRequest });

const contactChecks = (member: StaffMember, manage: boolean): EditCheck<ContactDraft>[] => [
  (draft) => manage && !draft.name.trim() && { field: "name", message: "Name is required." },
  // Staff without an account may have no phone number yet.
  (draft) => member.hasAccount && member.mobile !== null && !draft.mobile.trim() && { field: "mobile", message: "Enter the phone number." },
  (draft) => {
    const checked = emailText.safeParse(draft.secondaryEmail);
    return !checked.success && { field: "secondaryEmail", message: checked.error.issues[0]?.message ?? "Enter a valid email address." };
  },
];
// The person's own phone, secondary email and work texts, with the name and the
// address for the Admin; a value the viewer can't see is never sent.
async function saveContact(member: StaffMember, draft: ContactDraft, { manage }: Who): Promise<StaffMember> {
  if (same(draft, contactDraftOf(member))) return member;
  const mobile = draft.mobile.trim();
  return updateMember(member, {
    ...(member.mobile !== null && (mobile || member.hasAccount) ? { mobile } : {}),
    secondaryEmail: draft.secondaryEmail,
    smsConsent: draft.smsConsent,
    ...(manage && { name: draft.name.trim() }),
    ...(manage && member.address !== null && { address: draft.address }),
  });
}
// The profile's fields, then the skills' own request, each only when it
// changed. When the skills fail after the rest saved, the card stays in Edit on
// the saved profile with the skills still typed.
async function saveWork(member: StaffMember, draft: WorkDraft, { manage, writesSkills }: Who): Promise<StaffMember> {
  const { skills, role, ...fields } = draft;
  const { skills: heldSkills, role: heldRole, ...savedFields } = workDraftOf(member, writesSkills);
  let saved = member;
  if (manage && !(same(fields, savedFields) && role === heldRole))
    saved = await updateMember(member, { ...fields, ...(role && role !== heldRole ? { role: roleKeySchema.parse(role) } : {}) });
  if (skills && !same(skills, heldSkills)) {
    try {
      saved = { ...saved, skills: await skillsApi.setStaffSkills(member.id, { skills }) };
    } catch (cause) {
      if (saved !== member) throw new PartlySaved(saved, cause);
      throw cause;
    }
    void refreshSkills();
  }
  return saved;
}

// ---- The cards --------------------------------------------------------------

function ProfileCards({ member, manage, own, onChanged, onVisibleCards }: {
  member: StaffMember; manage: boolean; own: boolean; onChanged: (member: StaffMember) => void;
  onVisibleCards?: (ids: string[]) => void;
}) {
  const permissions = usePermissions();
  const writesSkills = permissions.can("staff.skills.write");
  const who = { manage, own, writesSkills };
  const shared = { record: member, load: staffApi.get, onSaved: onChanged, what: "staff member" };
  const contact = usePageEdit({
    ...shared,
    canEdit: manage || own,
    draftOf: contactDraftOf,
    checks: contactChecks(member, manage),
    save: (record, draft) => saveContact(record, draft, who),
  });
  const work = usePageEdit({
    ...shared,
    canEdit: manage || writesSkills,
    draftOf: (record) => workDraftOf(record, writesSkills),
    save: (record, draft) => saveWork(record, draft, who),
  });
  const proposal = usePageEdit({
    ...shared,
    canEdit: manage || own,
    draftOf: (record) => proposalDraftOf(record, manage),
    save: (record, draft) => manage
      ? same(draft, proposalDraftOf(record, true)) ? Promise.resolve(record) : updateMember(record, draft)
      : staffApi.requestProposalBio(record.id, draft),
  });
  // One card at a time.
  const all = [contact, work, proposal];
  const row = member as unknown as Record<string, unknown>;
  return (
    <RecordPageLayout pageKey="staff.detail">
    <PageGrid pageKey="staff.detail" record={{ source: "staff", id: member.id, row }} columns={staffColumns} onVisibleIds={onVisibleCards}>
      <Block id="staff-facts" name="Contact" h={heights["staff-facts"]}>
        <ContactCard member={member} row={row} manage={manage} edit={contact} onChanged={onChanged}
          action={contact.canEdit && <LayoutItem id="staff.contact.edit" name="Edit">
            <CardEditActions edit={contact} all={all} name="Edit Contact" saved={<T id="staff.contact.saved">Contact saved</T>} />
          </LayoutItem>} />
      </Block>
      <Block id="staff-positions" name="Work" h={heights["staff-positions"]}>
        <WorkCard member={member} manage={manage} own={own} giver={permissions.actor?.role} edit={work}
          action={work.canEdit && <LayoutItem id="staff.work.edit" name="Edit">
            <CardEditActions edit={work} all={all} name="Edit Work" saved={<T id="staff.work.saved">Work saved</T>} />
          </LayoutItem>} />
      </Block>
      {(own || editsSchedule(permissions.actor)) && (
        <Block id="staff-availability" name="Availability" h={heights["staff-availability"]}>
          <AvailabilityCard userId={member.id} title={<T id="staff.availability.title">Availability</T>} />
        </Block>
      )}
      {(own || permissions.can("tasks.completed.read")) && (
        <Block id="completed-tasks" name="Completed Tasks" h={heights["completed-tasks"]}>
          <CompletedTasksCard id={member.id} />
        </Block>
      )}
      <Block id="staff-notes" name="Notes" h={heights["staff-notes"]}>
        <NotesCard place={{ kind: "staff", key: member.id }} />
      </Block>
      <Block id="staff-proposal" name="Shown on Proposals" h={heights["staff-proposal"]}>
        <ProposalBioCard member={member} manage={manage} own={own} edit={proposal} onChanged={onChanged}
          action={proposal.canEdit && <LayoutItem id="staff.proposal-bio.edit" name="Edit">
            <CardEditActions edit={proposal} all={all} name="Edit Shown on Proposals"
              saved={manage ? <T id="staff.proposal-bio.saved">Proposal details saved</T> : <T id="staff.proposal-bio.sent-for-approval">Sent for approval</T>}
              save={manage ? undefined : <T id="staff.proposal-bio.submit">Submit for Approval</T>} />
          </LayoutItem>} />
      </Block>
      {own && (
        <Block id="notification-preferences" name="Notification Preferences" h={heights["notification-preferences"]} ownRow>
          <EmailSettings title={<T id="notifications.settings.title">Notifications</T>} />
        </Block>
      )}
    </PageGrid>
    </RecordPageLayout>
  );
}

const byAdmin = <T id="staff.profile.changed-by-admin">Changed by an Admin</T>;

// How to reach the person. In Edit the card shows every field it saves,
// whatever boxes the Admin gave it.
function ContactCard({ member, row, manage, edit, action, onChanged }: {
  member: StaffMember; row: Record<string, unknown>; manage: boolean; edit: PageEdit<ContactDraft>; action: ReactNode;
  onChanged: (member: StaffMember) => void;
}) {
  const { draft, set } = edit;
  const optional = useCopy("staff.contact.optional.placeholder", "Optional");
  const title = <T id="staff.contact.title">Contact</T>;
  if (draft)
    return (
      <Section title={title} editing action={action}>
        <ErrorText message={edit.error} />
        <div className="info-grid profile-facts">
          {manage && <InfoItem label={<T id="staff.staff-summary.name">Name</T>} editing required
            input={<input aria-label="Name" value={draft.name} maxLength={200} onChange={(event) => set("name", event.target.value)} {...edit.field("name", true)} />}>
            {member.name}
          </InfoItem>}
          <InfoItem label={<T id="staff.contact.phone">Phone</T>} editing required={member.hasAccount && member.mobile !== null}
            input={member.mobile !== null
              ? <input aria-label="Phone" type="tel" value={draft.mobile} maxLength={40} onChange={(event) => set("mobile", event.target.value)} {...edit.field("mobile", member.hasAccount)} />
              : undefined}>
            {mobileLabel(member.mobile)}
          </InfoItem>
          <InfoItem label={<T id="staff.contact.secondary-email">Secondary Email</T>} editing
            input={<input aria-label="Secondary Email" type="email" value={draft.secondaryEmail} maxLength={254} placeholder={optional}
              data-copy-id="staff.contact.optional.placeholder" onChange={(event) => set("secondaryEmail", event.target.value)} {...edit.field("secondaryEmail")} />}>
            {member.secondaryEmail || "—"}
          </InfoItem>
          {manage && member.hasAccount
            ? <div className="info-item info-item--editing info-item--wide">
                <small className="field-label"><T id="staff.contact.email">Email</T></small>
                <StaffEmailChange member={member} onChanged={onChanged} />
              </div>
            : <InfoItem label={<T id="staff.contact.email">Email</T>} editing note={member.hasAccount && byAdmin}>{member.email || "—"}</InfoItem>}
          <InfoItem label={<T id="staff.staff-summary.address">Address</T>} editing wide={manage} note={!manage && byAdmin}
            input={manage && member.address !== null
              ? <textarea aria-label="Address" rows={2} value={draft.address} maxLength={1000} onChange={(event) => set("address", event.target.value)} {...edit.field("address")} />
              : undefined}>
            <span className="staff-address">{hiddenLabel(member.address)}</span>
          </InfoItem>
          <div className="info-item info-item--wide">
            <small className="field-label"><T id="staff.contact.work-texts">Work Texts</T></small>
            <label className="staff-consent"><RoundCheck checked={draft.smsConsent} onChange={(event) => set("smsConsent", event.target.checked)} /><T id="staff.staff-form.sms-consent">Text Me Work Updates (SMS)</T></label>
            <OptedIn member={member} />
          </div>
        </div>
      </Section>
    );
  return (
    <FieldCard cardKey="staff-facts" source="staff" row={row} title={title} action={action} fields={["mobile", "email", "address"]}>
      <Section title={title} action={action}>
        <div className="info-grid profile-facts">
          <InfoItem label={<T id="staff.contact.phone">Phone</T>}>{mobileLabel(member.mobile)}</InfoItem>
          <InfoItem label={<T id="staff.contact.email">Email</T>} note={member.hasAccount && <T id="staff.contact.email-note">Primary, used to sign in</T>}>
            <EmailText email={member.email} />
          </InfoItem>
          <InfoItem label={<T id="staff.contact.secondary-email">Secondary Email</T>}><EmailText email={member.secondaryEmail} /></InfoItem>
          <InfoItem label={<T id="staff.staff-summary.address">Address</T>}><span className="staff-address">{hiddenLabel(member.address)}</span></InfoItem>
          <InfoItem label={<T id="staff.contact.work-texts">Work Texts</T>} note={<OptedIn member={member} />}>
            {member.smsConsent ? <T id="staff.contact.work-texts-on">On</T> : <T id="staff.contact.work-texts-off">Off</T>}
          </InfoItem>
        </div>
      </Section>
    </FieldCard>
  );
}

function OptedIn({ member }: { member: StaffMember }) {
  if (!member.smsConsent || !member.smsConsentAt) return null;
  return <span className="staff-opted-in"><T id="staff.staff-form.opted-in">Opted in </T>{dateTimeLabel(member.smsConsentAt)}</span>;
}

// An account's email changes on its own (the email-change flow): the person is
// told and keeps their Google sign-in. Their own changes with the page, which
// signs them in again with it.
function StaffEmailChange({ member, onChanged }: { member: StaffMember; onChanged: (member: StaffMember) => void }) {
  const own = usePermissions().actor?.userId === member.id;
  const [changing, setChanging] = useState(false);
  const [email, setEmail] = useState(member.email);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const saveEmail = async () => {
    setSaving(true); setError("");
    try {
      await request(userSchema, `/api/admin/users/${member.id}/email`, "PUT", { email });
      if (own) return window.location.reload();
      onChanged(await staffApi.get(member.id));
      setChanging(false);
    } catch (cause) { setError((cause as Error).message); }
    finally { setSaving(false); }
  };
  return (
    <span className="email-edit-row">
      {changing ? (
        <>
          <input aria-label="Email" type="email" value={email} maxLength={254} onChange={(event) => setEmail(event.target.value)} />
          <Button type="button" variant="outline" disabled={saving} onClick={() => void saveEmail()}><T id="staff.staff-form.save-email">Save Email</T></Button>
          <Button type="button" variant="ghost" shortcut="cancel-editing" data-drops="" onClick={() => setChanging(false)}><T id="staff.staff-form.cancel-email">Cancel</T></Button>
        </>
      ) : (
        <>
          <input aria-label="Email" type="email" value={member.email} readOnly />
          <Button type="button" variant="outline" onClick={() => { setEmail(member.email); setChanging(true); }}><T id="staff.staff-form.change-email">Change</T></Button>
        </>
      )}
      <ErrorText message={error} />
    </span>
  );
}

// What the person can be booked for: positions, skills, drives and a car. The
// role shows in the header; the Admin changes it here.
function WorkCard({ member, manage, own, giver, edit, action }: {
  member: StaffMember; manage: boolean; own: boolean; giver: string | undefined; edit: PageEdit<WorkDraft>; action: ReactNode;
}) {
  const { draft, set } = edit;
  // The Admin's fields, while the card is in Edit.
  const admin = manage ? draft : null;
  const note = draft && !admin && byAdmin;
  const editing = draft !== null;
  const yesNo = (key: "drives" | "hasCar", label: string) => admin && (
    <Dropdown aria-label={label} variant="field" value={yesNoValue(admin[key])} options={yesNoOptions}
      onValueChange={(next) => set(key, yesNoParse(next))} />
  );
  const changesRole = !own && mayGiveRole(giver, member.role);
  return (
    <Section title={<T id="staff.work.title">Work</T>} editing={editing} action={action}>
      <ErrorText message={edit.error} />
      <div className="info-grid profile-facts">
        {admin && member.role && (
          <InfoItem label={<T id="staff.staff-form.role">Role</T>} editing
            note={own ? <T id="staff.work.own-role">Changed by another Admin</T> : !changesRole && <T id="staff.work.engineer-role">Changed by a Software Engineer</T>}
            input={changesRole
              ? <span className="info-item-inputs" data-edit-field="role">
                  <Dropdown aria-label="Role" variant="field" value={admin.role ?? ""} aria-invalid={edit.problem?.field === "role" || undefined}
                    options={assignableRoles(giver, true).map((role) => ({ value: role, label: roleLabel(role) }))}
                    onValueChange={(next) => set("role", next)} />
                </span>
              : undefined}>
            {roleLabel(member.role)}
          </InfoItem>
        )}
        <div className="info-item--wide">
          <small className="field-label"><T id="staff.staff-profile.positions">Positions</T></small>
          {admin
            ? <div role="group" {...edit.field("positions")}>
                <ListCheckboxes list="staff_position" legend="Positions" values={admin.positions} onChange={(positions) => set("positions", positions)} />
              </div>
            : <div className="staff-position-chips">{member.positions.length
                ? member.positions.map((position) => <span key={position} className="badge neutral">{position}</span>)
                : <strong className="field-value">—</strong>}</div>}
          {note && <span className="info-item__note">{note}</span>}
        </div>
        <div className="info-item--wide">
          <small className="field-label"><T id="staff.skills.title">Skills</T></small>
          <StaffSkills member={member} draft={draft?.skills ?? null}
            onDraft={(change) => edit.update("skills", (rows) => rows && change(rows))} />
        </div>
        <InfoItem label={<T id="staff.staff-summary.drives">Drives</T>} editing={editing} input={yesNo("drives", "Drives") ?? undefined} note={note}>{yesNoLabel(member.drives)}</InfoItem>
        <InfoItem label={<T id="staff.staff-summary.has-a-car">Has a Car</T>} editing={editing} input={yesNo("hasCar", "Has a Car") ?? undefined} note={note}>{yesNoLabel(member.hasCar)}</InfoItem>
      </div>
    </Section>
  );
}

// The title and bio on proposals' "The Team" section. The Admin saves them; the
// person's own go to the Admin for approval, and proposals use the live values
// until then.
function ProposalBioCard({ member, manage, own, edit, action, onChanged }: {
  member: StaffMember; manage: boolean; own: boolean; edit: PageEdit<ProposalDraft>; action: ReactNode;
  onChanged: (member: StaffMember) => void;
}) {
  const { draft, set } = edit;
  const pending = own && !manage ? (member.proposalRequest ?? null) : null;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const titlePlaceholder = useCopy("staff.proposal-bio.title.placeholder", "e.g. Event Captain");
  const withdraw = async (id: string) => {
    setBusy(true); setError("");
    try {
      await approvalsApi.withdraw(id);
      onChanged(await staffApi.get(member.id));
    } catch (cause) { setError((cause as Error).message); } finally { setBusy(false); }
  };
  return (
    <Section title={<T id="staff.proposal-bio.shown-on-proposals">Shown on Proposals</T>} editing={draft !== null} action={action}>
      <ErrorText message={error || edit.error} />
      {draft ? (
        <div className="profile-stack">
          <p className="settings-hint"><T id="staff.proposal-bio.hint">Both are optional. With neither, proposals show only the name.</T></p>
          <InfoItem label={<T id="staff.proposal-bio.title">Proposal Title</T>} editing
            input={<input aria-label="Proposal Title" maxLength={100} placeholder={titlePlaceholder} data-copy-id="staff.proposal-bio.title.placeholder"
              value={draft.proposalTitle} onChange={(event) => set("proposalTitle", event.target.value)} {...edit.field("proposalTitle")} />}>{member.proposalTitle}</InfoItem>
          <InfoItem label={<T id="staff.proposal-bio.bio">Proposal Bio</T>} editing
            input={<textarea aria-label="Proposal Bio" rows={5} maxLength={600} value={draft.proposalBio} onChange={(event) => set("proposalBio", event.target.value)} {...edit.field("proposalBio")} />}>{member.proposalBio}</InfoItem>
        </div>
      ) : pending && (
        <div className="proposal-bio-pending" role="status">
          <span className="badge"><T id="staff.proposal-bio.waiting">Change Waiting for Admin</T></span>{" "}
          <T id="staff.proposal-bio.sent" values={{ when: dateTimeLabel(pending.sentAt) }}>{"Sent {when}"}</T>{" "}
          <Button variant="outline" disabled={busy} onClick={() => void withdraw(pending.id)}><T id="staff.proposal-bio.withdraw">Withdraw Request</T></Button>
        </div>
      )}
      <div className="proposal-bio-live" role="group" aria-label="Live on Proposals Now">
        <small className="field-label"><T id="staff.proposal-bio.live">Live on Proposals Now</T></small>
        <p><strong>{member.name}</strong>{member.proposalTitle ? <> · {member.proposalTitle}</> : null}</p>
        {member.proposalBio && <p className="proposal-bio-text">{member.proposalBio}</p>}
      </div>
    </Section>
  );
}
