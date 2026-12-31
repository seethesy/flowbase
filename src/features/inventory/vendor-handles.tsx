import { ExternalLink, Plus } from "lucide-react";
import { T, LabelT, useCopy } from "../../app/copy";
import { Button } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import {
  MAX_HANDLES,
  handleLink,
  handlePlatformLabels,
  handlePlatforms,
  handleText,
  type HandlePlatform,
  type VendorHandle,
} from "../../../shared/vendors";
import "../home/marketing-lists.css";

// A partner's social handles. HandleChips shows them as chips that
// open the profile in a new tab (plain text when there is no page to open);
// HandleRows edits them as rows of platform and handle, in the vendor form, the
// vendor page's Marketing card and Marketing › Partners.

export function HandleChips({ handles, compact = false }: { handles: VendorHandle[]; compact?: boolean }) {
  if (!handles.length) return <>—</>;
  const shown = compact ? handles.slice(0, 3) : handles;
  return (
    <ul className="handle-chips" aria-label="Handles">
      {shown.map((handle, index) => {
        const href = handleLink(handle);
        const label = <><LabelT id="labels.handle-platform" value={handle.platform}>{handlePlatformLabels[handle.platform]}</LabelT>: <span>{handleText(handle)}</span></>;
        return (
          <li key={index}>
            {href
              ? <a className="handle-chip tap-target" href={href} target="_blank" rel="noopener noreferrer" title={href}>{label} <ExternalLink aria-hidden size={11} /></a>
              : <span className="handle-chip">{label}</span>}
          </li>
        );
      })}
      {shown.length < handles.length && <li><span className="handle-chip">+{handles.length - shown.length}</span></li>}
    </ul>
  );
}

// `field` (the vendor page's Edit) marks each handle's input as
// `handles.<index>`, so Save changes can point at it.
export function HandleRows({ handles, onChange, field }: {
  handles: VendorHandle[];
  onChange: (handles: VendorHandle[]) => void;
  field?: (key: string, required?: boolean) => Record<string, unknown>;
}) {
  const placeholder = useCopy("vendors.handles.placeholder", "@name or https://…");
  const update = (index: number, patch: Partial<VendorHandle>) =>
    onChange(handles.map((handle, at) => (at === index ? { ...handle, ...patch } : handle)));
  return (
    <div className="handle-rows">
      {handles.map((handle, index) => (
        <div className="handle-row" key={index} role="group" aria-label={`Handle ${index + 1}`}>
          <Dropdown aria-label={`Handle ${index + 1} Platform`} variant="field" value={handle.platform}
            options={handlePlatforms.map((platform) => ({ value: platform, label: handlePlatformLabels[platform] }))}
            onValueChange={(value) => update(index, { platform: value as HandlePlatform })} />
          <input aria-label={`Handle ${index + 1}`} value={handle.handle} maxLength={300} placeholder={placeholder} data-copy-id="vendors.handles.placeholder"
            {...field?.(`handles.${index}`, true)}
            onChange={(event) => update(index, { handle: event.target.value })} />
          <Button type="button" variant="ghost" onClick={() => onChange(handles.filter((_, at) => at !== index))}>
            <T id="vendors.handles.remove">Remove</T>
          </Button>
        </div>
      ))}
      {handles.length < MAX_HANDLES && (
        <Button type="button" variant="outline" onClick={() => onChange([...handles, { platform: "instagram", handle: "" }])}>
          <Plus aria-hidden size={14} /> <T id="vendors.handles.add">Add Handle</T>
        </Button>
      )}
    </div>
  );
}
