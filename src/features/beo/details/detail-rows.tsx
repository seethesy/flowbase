import { Fragment, useMemo, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { Check, Square } from "lucide-react";
import type { DetailLine, DetailPicture, DetailRow, DetailText } from "../../../../shared/beo-details";
import { imageSrc } from "../../../../shared/tiptap-doc";
import { T } from "../../../app/copy";
import { MediaViewer } from "../../common/media-viewer";
import { GuestTag } from "../../common/guest-restrictions";

// The document's lines as rows of a card: facts with their label at the left, lines
// with what stands at their right, and photos that open over the whole screen.

// A long email goes on after its @, not in the middle of a word.
const breakable = (text: string): ReactNode => text.split("@").map((part, index) => (index ? <Fragment key={index}>@<wbr />{part}</Fragment> : part));

export function Texts({ texts }: { texts: readonly DetailText[] }) {
  return texts.map(({ text, link, ...look }, index) => {
    const words = look.open ? <span className="beo-open">{text}</span> : link ? <a className="text-link" href={link} target="_blank" rel="noreferrer">{text}</a> : breakable(text);
    const name = clsx(look.bold && "is-bold", look.italic && "is-italic", look.quiet && "is-quiet", look.underline && "is-underlined", look.strike && "is-struck");
    return <span key={index} className={name || undefined}>{words}</span>;
  });
}

function Under({ lines }: { lines: readonly DetailText[][] }) {
  return lines.map((texts, index) => <span key={index} className="beo-row__under"><Texts texts={texts} /></span>);
}

function Mark({ row }: { row: DetailLine }) {
  if (row.check !== null)
    return <span className="beo-row__mark">{row.check
      ? <><Check size={18} aria-hidden /><span className="sr-only"><T id="beo-details.done">Done</T></span></>
      : <><Square size={18} aria-hidden /><span className="sr-only"><T id="beo-details.not-done">Not Done</T></span></>}</span>;
  return row.mark ? <span className="beo-row__mark">{row.mark}</span> : null;
}

function Line({ row }: { row: DetailLine }) {
  return (
    <li className={clsx("beo-row", row.mark && "is-listed")} style={row.level ? { paddingLeft: row.level * 16 } : undefined}>
      {row.kind === "moment" ? row.lead && <span className="beo-row__time">{row.lead}</span> : <Mark row={row} />}
      <span className="beo-row__body">
        <span className="beo-row__text"><Texts texts={row.text} /></span>
        <Under lines={row.under} />
        {row.tags.length > 0 && (
          <span className="beo-row__tags">
            {row.tags.map(({ label, tone }) => (tone === "plain" ? <span key={label} className="status-pill status-pill--neutral">{label}</span> : <GuestTag key={label} tone={tone} label={label} />))}
          </span>
        )}
      </span>
      {row.end && <span className="beo-row__end">{row.end}</span>}
    </li>
  );
}

function Fact({ row }: { row: DetailLine }) {
  return (
    <div className="beo-fact">
      <dt>{row.lead}</dt>
      <dd><Texts texts={row.text} /><Under lines={row.under} /></dd>
    </div>
  );
}

// Rows of one kind that follow each other are one list.
type Block = { kind: "facts" | "lines"; rows: DetailLine[] } | { kind: "group"; row: DetailLine } | { kind: "pictures"; pictures: DetailPicture[] } | { kind: "rule" };
function blocksOf(rows: readonly DetailRow[]): Block[] {
  return rows.reduce<Block[]>((all, row) => {
    if (row.kind === "pictures" || row.kind === "rule") return [...all, row];
    if (row.kind === "group") return [...all, { kind: "group", row }];
    const kind = row.kind === "fact" ? "facts" : "lines";
    const last = all.at(-1);
    if (last?.kind === kind) last.rows.push(row);
    else all.push({ kind, rows: [row] });
    return all;
  }, []);
}

export function DetailRows({ rows }: { rows: readonly DetailRow[] }) {
  const [viewed, setViewed] = useState<number | null>(null);
  const pictures = rows.flatMap((row) => (row.kind === "pictures" ? row.pictures : []));
  const shown = viewed === null ? null : pictures[viewed];
  const draw = (block: Block, index: number): ReactNode => {
    switch (block.kind) {
      case "facts": return <dl key={index} className="beo-facts">{block.rows.map((row, at) => <Fact key={at} row={row} />)}</dl>;
      case "lines": return <ul key={index} className="beo-rows">{block.rows.map((row, at) => <Line key={at} row={row} />)}</ul>;
      case "group": return (
        <div key={index} className="beo-group">
          <h3><Texts texts={block.row.text} /></h3>
          {block.row.end && <span className="beo-row__end">{block.row.end}</span>}
          <Under lines={block.row.under} />
        </div>
      );
      case "pictures": return (
        <ul key={index} className="beo-photos">
          {block.pictures.map((picture) => <li key={pictures.indexOf(picture)}><Photo picture={picture} onOpen={() => setViewed(pictures.indexOf(picture))} /></li>)}
        </ul>
      );
      case "rule": return <hr key={index} className="beo-rule" />;
    }
  };
  return (
    <>
      {blocksOf(rows).map(draw)}
      {pictures.length > 0 && (
        <MediaViewer item={shown && { title: nameOf(shown), kind: "photo", display: imageSrc(shown.image), original: imageSrc(shown.image) }}
          onStep={(by) => setViewed((now) => (now === null ? null : (now + by + pictures.length) % pictures.length))} onClose={() => setViewed(null)} />
      )}
    </>
  );
}

const nameOf = ({ caption, image }: DetailPicture) => caption || image.alt || "Photo";
function Photo({ picture, onOpen }: { picture: DetailPicture; onOpen: () => void }) {
  const src = useMemo(() => imageSrc(picture.image), [picture.image]);
  return (
    <button type="button" className="beo-photo" aria-label={`Open ${nameOf(picture)}`} onClick={onOpen}>
      <img src={src} alt="" width={picture.image.width} height={picture.image.height} />
      {picture.caption && <span>{picture.caption}</span>}
    </button>
  );
}
