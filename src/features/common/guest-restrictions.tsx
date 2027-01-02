import type { ReactNode } from "react";
import { clsx } from "clsx";
import { CircleCheck, Info, TriangleAlert, X } from "lucide-react";
import {
  confirmedText,
  restrictionState,
  type GuestRestrictions,
} from "../../../shared/guest-restrictions";
import { columnIcons, tagIcon, TAG_ICON_SIZE, tagIconPaths, type TagIcon, type TagTone } from "../../../shared/restriction-icons";
import { T } from "../../app/copy";
import "./guest-restrictions.css";

// The one look of an allergy or dietary tag, and the guest restrictions block,
// on the event page, the Kitchen BEO (screen and paper) and the BEO page. Amber
// with its allergen's picture, or green with a leaf: the icon and the word say it
// without the colour.

export function TagPicture({ icon, size = 16 }: { icon: TagIcon; size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox={`0 0 ${TAG_ICON_SIZE} ${TAG_ICON_SIZE}`} fill="none" stroke="currentColor"
      strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="guest-tag__icon">
      {tagIconPaths[icon].map((path) => <path key={path} d={path} />)}
    </svg>
  );
}

// `mark`, on a dish beside its event's restrictions: "warning" is an allergen a
// guest is allergic to, filled with a warning sign and a heavier edge; "plain" is
// any other allergen, outlined.
export function GuestTag({ tone, label, large = false, mark, onRemove }: { tone: TagTone; label: string; large?: boolean; mark?: "warning" | "plain"; onRemove?: () => void }) {
  return (
    <span className={clsx("guest-tag", `guest-tag--${tone}`, large && "guest-tag--large", mark && `guest-tag--${mark}`)} data-tag-tone={tone} data-tag-mark={mark}>
      {mark === "warning" && <TriangleAlert size={13} role="img" aria-label="Guest Allergy" className="guest-tag__icon guest-tag__warning" />}
      <TagPicture icon={tagIcon(tone, label)} size={large ? 18 : 13} />
      <span>{label}</span>
      {onRemove && (
        <button type="button" className="guest-tag__remove" aria-label={`Remove ${label}`} onClick={onRemove}>
          <X size={13} aria-hidden />
        </button>
      )}
    </span>
  );
}

// Several tags in a row that wraps.
export function GuestTags({ tone, labels, large, className }: { tone: TagTone; labels: readonly string[]; large?: boolean; className?: string }) {
  return (
    <ul className={clsx("guest-tags", className)}>
      {labels.map((label) => <li key={label}><GuestTag tone={tone} label={label} large={large} /></li>)}
    </ul>
  );
}

function Column({ tone, heading, labels }: { tone: TagTone; heading: ReactNode; labels: readonly string[] }) {
  return (
    <div className="guest-block__column" data-restrictions-column={tone}>
      <h3 className={`guest-block__heading guest-block__heading--${tone}`}><TagPicture icon={columnIcons[tone]} />{heading}</h3>
      {labels.length
        ? <GuestTags tone={tone} labels={labels} large />
        : <p className="guest-block__none"><T id="guest-restrictions.block.none">None</T></p>}
    </div>
  );
}

// The block at the top of the Kitchen BEO, its printout and the BEO: two columns
// of large tags with the kitchen's line under both, or the state that says nobody
// entered any, or that the client reported none. `band` puts the line beside the
// columns, on a page as wide as the Kitchen BEO; `children` comes last.
export function GuestRestrictionsBlock({ value, band = false, children }: { value: GuestRestrictions; band?: boolean; children?: ReactNode }) {
  const state = restrictionState(value);
  const detail = value.detail && <p className="guest-block__detail">{value.detail}</p>;
  return (
    <section className={clsx("guest-block", `guest-block--${state}`, band && "guest-block--band")} aria-label="Guest Restrictions" data-restrictions={state}>
      {state === "restrictions" ? (
        <>
          <div className="guest-block__columns">
            <Column tone="allergy" heading={<T id="guest-restrictions.block.allergies">Allergies</T>} labels={value.allergies} />
            <Column tone="dietary" heading={<T id="guest-restrictions.block.dietary">Dietary</T>} labels={value.dietary} />
          </div>
          {detail}
        </>
      ) : (
        <div className="guest-block__state">
          {state === "none_reported" ? <CircleCheck size={20} aria-hidden /> : <Info size={20} aria-hidden />}
          <div>
            {state === "none_reported" ? (
              <>
                <h3><T id="guest-restrictions.block.none-reported">No guest restrictions reported</T></h3>
                {value.noneReported && <p>{confirmedText(value.noneReported)}</p>}
              </>
            ) : (
              <>
                <h3><T id="guest-restrictions.block.not-reviewed">Guest restrictions not reviewed</T></h3>
                <p><T id="guest-restrictions.block.not-reviewed-detail">Nobody has entered allergies or dietary needs for this event. Check the event notes below and ask the salesperson.</T></p>
              </>
            )}
            {detail}
          </div>
        </div>
      )}
      {children}
    </section>
  );
}
