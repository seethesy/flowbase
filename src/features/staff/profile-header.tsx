import { lazy, Suspense, useRef, useState, type ReactNode } from "react";
import { Camera } from "lucide-react";
import type { StaffMember } from "../../../shared/staff";
import { T } from "../../app/copy";
import { removePicture, useHasPicture } from "../../app/profile-pictures";
import { ErrorText, PageHeader, RoleText, confirmDialog, showToast } from "../../components/shared";
import { PersonAvatar } from "../../components/shared/person-avatar";
import { Dropdown } from "../../components/ui/Dropdown";
import type { ChosenPicture } from "./picture-crop";
import "./profile-header.css";

// The crop preview loads with the first file chosen.
const crop = () => import("./picture-crop");
const PictureCrop = lazy(() => crop().then((module) => ({ default: module.PictureCrop })));

// The top of a person's profile (their page, and their own on Settings ›
// Profile): their picture before the name, their role and whether they are
// active beside it. The person presses their picture to change or remove it;
// whoever manages users may only remove someone else's.
export function ProfileHeader({ pageKey, id, name, own, manage, titleAside, subtitle, children }: {
  pageKey: string;
  id: string;
  name: string;
  own: boolean;
  manage: boolean;
  titleAside: ReactNode;
  subtitle?: ReactNode;
  children?: ReactNode;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<ChosenPicture | null>(null);
  const [error, setError] = useState("");
  const has = useHasPicture(id);
  const circle = <PersonAvatar id={id} name={name} className="avatar profile-picture" />;

  const open = async (picked: File) => {
    setError("");
    try {
      setChosen(await (await crop()).openPicture(picked));
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  const close = () => {
    if (chosen) URL.revokeObjectURL(chosen.url);
    setChosen(null);
  };
  const remove = async () => {
    setError("");
    const ok = await confirmDialog({
      title: own ? <T id="staff.picture.remove-own">Remove your picture?</T> : <T id="staff.picture.remove-ask" values={{ name }}>{"Remove {name}'s picture?"}</T>,
      body: <T id="staff.picture.remove-body">Initials show in its place.</T>,
      confirmLabel: <T id="staff.picture.remove">Remove Picture</T>,
      tone: "danger",
    });
    if (!ok) return;
    try {
      await removePicture(id);
      showToast({ lead: <T id="staff.picture.removed">Picture removed</T> });
    } catch (cause) {
      setError((cause as Error).message);
    }
  };

  const options = [
    ...(own ? [{ value: "upload", label: <T id="staff.picture.upload">Upload Picture</T>, text: "Upload Picture" }] : []),
    ...(has && (own || manage) ? [{ value: "remove", label: <T id="staff.picture.remove">Remove Picture</T>, text: "Remove Picture", danger: true }] : []),
  ];
  return (
    <PageHeader pageKey={pageKey} title={name} titleAside={titleAside} subtitle={subtitle} belowTitle={<ErrorText message={error} />}
      lead={options.length ? <>
        <Dropdown variant="pill" className="profile-picture-menu" aria-label={own ? "Your profile picture" : `${name}'s profile picture`} value="" options={options}
          summary={<>{circle}<span className="profile-picture-menu__badge"><Camera size={12} aria-hidden="true" /></span></>}
          onValueChange={(choice) => (choice === "upload" ? file.current?.click() : void remove())} />
        <input ref={file} type="file" hidden accept="image/jpeg,image/png,image/webp" aria-label="Profile picture file"
          onChange={(event) => {
            const [picked] = event.target.files ?? [];
            // The same file can be chosen again.
            event.target.value = "";
            if (picked) void open(picked);
          }} />
        {chosen && <Suspense fallback={null}><PictureCrop userId={id} picture={chosen} onClose={close} /></Suspense>}
      </> : circle}>
      {children}
    </PageHeader>
  );
}

// Staff without an account have no role.
export function ProfileRole({ role }: { role: string | null }) {
  return role
    ? <span className="status-pill status-pill--info" data-staff-role={role}><RoleText role={role} /></span>
    : <span className="status-pill status-pill--neutral" data-staff-role=""><T id="staff.staff-profile.no-account">{"No {crmName} account"}</T></span>;
}

// How a person's status reads: Invited until they sign in, then Active or Inactive.
export type ProfileStatus = "pending" | "active" | "deactivated";
export const profileStatusOf = (person: Pick<StaffMember, "status" | "active">): ProfileStatus =>
  person.status === "pending" ? "pending" : person.active ? "active" : "deactivated";
export const profileStatusTone = { pending: "warning", active: "success", deactivated: "neutral" } as const;
export const profileStatusText = {
  pending: <T id="staff.status.invited">Invited</T>,
  active: <T id="staff.status.active">Active</T>,
  deactivated: <T id="staff.status.inactive">Inactive</T>,
};
export function ProfileStatusPill({ status }: { status: ProfileStatus }) {
  return <span className={`status-pill status-pill--${profileStatusTone[status]}`} data-staff-status={status}>{profileStatusText[status]}</span>;
}
