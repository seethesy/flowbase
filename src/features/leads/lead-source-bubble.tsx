import { ArrowUpRight } from "lucide-react";
import { originSourceLabels, type LeadChannel } from "../../../shared/leads";
import { LabelT, useCopy } from "../../app/copy";

// A lead's Source as a bubble. With a link back to the source site it
// is a coloured link that opens that page in a new tab (and, being a link, never
// opens the lead's row); without one it is a grey bubble that does nothing.
export function safeSourceUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

// Known sites get their own tint; any other linked source uses the default one.
export function sourceTone(source: string): string {
  const key = source.toLowerCase();
  if (key.includes("thumbtack")) return "thumbtack";
  if (key.includes("knot")) return "knot";
  return "linked";
}

// With no source text, an event added in the app or imported shows where it
// came from ("Added in app", "Imported"); a lead with none shows nothing.
export const originLabel = (source: string, channel?: LeadChannel | null): string | null =>
  source.trim() || !channel ? null : originSourceLabels[channel] ?? null;

export function LeadSourceBubble({ source, url, channel }: { source: string; url?: string | null; channel?: LeadChannel | null }) {
  const label = useCopy("leads.inbox.source-link", "Open in {source}", { source });
  const href = safeSourceUrl(url);
  const origin = originLabel(source, channel);
  if (origin && channel)
    return (
      <span className="lead-source lead-source--plain" onClick={(event) => event.stopPropagation()}>
        <LabelT id="labels.lead-origin" value={channel}>{origin}</LabelT>
      </span>
    );
  if (!source) return <>—</>;
  if (!href)
    return (
      <span className="lead-source lead-source--plain" onClick={(event) => event.stopPropagation()}>
        {source}
      </span>
    );
  return (
    <a className={`lead-source lead-source--${sourceTone(source)}`} href={href} target="_blank" rel="noopener noreferrer"
      aria-label={label} title={label} draggable={false} onClick={(event) => event.stopPropagation()}>
      {source}
      <ArrowUpRight aria-hidden="true" className="lead-source__mark" />
    </a>
  );
}
