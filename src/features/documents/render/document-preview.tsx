import { memo, useEffect, useMemo, useState } from "react";
import type { DocModel } from "../../../../shared/doc-model";
import { imageSrc } from "../../../../shared/tiptap-doc";
import { Plural } from "../../../app/copy";
import { ErrorText, LoadingSkeleton } from "../../../components/shared";
import { browserFonts, PREVIEW_FAMILY, previewFontFaces } from "./fonts";
import { BOX_DASH, ICON_STROKE, LETTER, boxPath, layoutDocument, type Layout, type LayoutItem, type LayoutPage, type Metrics } from "../../../../shared/doc-layout";
import { familiesOf, metricsOf, prepare } from "../../../../shared/doc-pdf";
import { TAG_ICON_SIZE, tagIconPaths } from "../../../../shared/restriction-icons";
import "./document-preview.css";

// The client preview: the document's pages exactly as the PDF draws
// them (the same layout, measured with the same font files).

const family = (font: Layout["fonts"]["body"]) =>
  font === "Playfair Display" ? `"${PREVIEW_FAMILY}", Georgia, serif` : font === "Helvetica" ? "Helvetica, Arial, sans-serif" : '"Times New Roman", Times, serif';

export function useDocumentLayout(model: DocModel | null) {
  const [state, setState] = useState<{ layout: Layout | null; error: string }>({ layout: null, error: "" });
  useEffect(() => {
    if (!model) return;
    let live = true;
    prepare(model, browserFonts)
      .then(({ layout }) => { if (live) setState({ layout, error: "" }); })
      .catch((cause: Error) => { if (live) setState({ layout: null, error: cause.message }); });
    return () => { live = false; };
  }, [model]);
  return state;
}

// The same for pages someone is typing on: once its fonts are here, a model is laid
// out in the render it changed in.
const measures = new Map<string, Metrics>();
export function useLiveLayout(model: DocModel): { layout: Layout | null; metrics: Metrics | null; error: string } {
  const families = familiesOf(model);
  const key = Object.values(families).join("|");
  const [, setLoaded] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (measures.has(key)) return;
    let live = true;
    metricsOf(familiesOf(model), browserFonts)
      .then((metrics) => { measures.set(key, metrics); if (live) setLoaded(key); })
      .catch((cause: Error) => { if (live) setError(cause.message); });
    return () => { live = false; };
  }, [key, model]);
  const metrics = measures.get(key) ?? null;
  const layout = useMemo(() => (metrics ? layoutDocument(model, metrics) : null), [model, metrics]);
  return { layout, metrics, error };
}

function Item({ item, fonts, sources }: { item: LayoutItem; fonts: Layout["fonts"]; sources: Sources }) {
  switch (item.kind) {
    case "text": {
      const [face, style] = item.face.split("-") as [keyof Layout["fonts"], string];
      return (
        <text x={item.x} y={item.y} fontSize={item.size} fill={`#${item.color}`} fontFamily={family(fonts[face])}
          fontWeight={style.startsWith("bold") ? 700 : 400} fontStyle={style.toLowerCase().includes("italic") ? "italic" : "normal"}
          textLength={item.width > 0 && !item.spacing ? item.width : undefined} lengthAdjust="spacingAndGlyphs" letterSpacing={item.spacing} xmlSpace="preserve">{item.text}</text>
      );
    }
    case "rect": return <rect x={item.x} y={item.y} width={item.w} height={item.h} fill={`#${item.fill}`} />;
    case "line": return <line x1={item.x1} y1={item.y1} x2={item.x2} y2={item.y2} stroke={`#${item.color}`} strokeWidth={item.width} />;
    case "dot": return <circle cx={item.x} cy={item.y} r={item.r} fill={`#${item.color}`} />;
    case "box": return (
      <path d={boxPath(item)} fill={`#${item.fill}`} stroke={item.width > 0 ? `#${item.color}` : "none"} strokeWidth={item.width} strokeDasharray={item.dashed ? BOX_DASH.join(" ") : undefined} />
    );
    case "icon": return (
      <g transform={`translate(${item.x} ${item.y}) scale(${item.size / TAG_ICON_SIZE})`} fill="none" stroke={`#${item.color}`} strokeWidth={ICON_STROKE} strokeLinecap="round" data-icon={item.icon}>
        {tagIconPaths[item.icon].map((path) => <path key={path} d={path} />)}
      </g>
    );
    case "arrow": {
      const s = item.size;
      return <path d={`M ${item.x} ${item.y - s / 2} L ${item.x + s} ${item.y} L ${item.x} ${item.y + s / 2} L ${item.x + s * 0.3} ${item.y} Z`} fill={`#${item.color}`} />;
    }
    case "image": return <image href={sources.get(item.image)} x={item.x} y={item.y} width={item.w} height={item.h} opacity={item.opacity} preserveAspectRatio="none" />;
  }
}

type Sources = Map<unknown, string>;
// One data URL per picture, however many pages show it.
export function usePictureSources(layout: Layout | null): Sources {
  const [made] = useState<Sources>(() => new Map());
  return useMemo(() => {
    for (const page of layout?.pages ?? [])
      for (const item of page.items) if (item.kind === "image" && !made.has(item.image)) made.set(item.image, imageSrc(item.image));
    return made;
  }, [layout, made]);
}

export const LayoutSheet = memo(function LayoutSheet({ page, of, fonts, sources }: { page: LayoutPage; of: number; fonts: Layout["fonts"]; sources: Sources }) {
  return (
    <svg className="document-preview-page" viewBox={`0 0 ${LETTER.width} ${LETTER.height}`} role="img" aria-label={`Page ${page.number} of ${of}`} data-page={page.number}>
      <rect width={LETTER.width} height={LETTER.height} fill="#ffffff" />
      {page.items.map((item, index) => <Item key={index} item={item} fonts={fonts} sources={sources} />)}
    </svg>
  );
});

export function LayoutPages({ layout }: { layout: Layout }) {
  const sources = usePictureSources(layout);
  return (
    <div className="document-preview-pages theme-light">
      <style>{previewFontFaces}</style>
      {layout.pages.map((page) => <LayoutSheet key={page.number} page={page} of={layout.pages.length} fonts={layout.fonts} sources={sources} />)}
    </div>
  );
}

export function DocumentPreview({ model }: { model: DocModel | null }) {
  const { layout, error } = useDocumentLayout(model);
  if (error) return <ErrorText message={error} />;
  if (!layout) return <LoadingSkeleton />;
  return (
    <>
      <p className="sr-only"><Plural id="documents.preview.pages" count={layout.pages.length} one="{count} page" other="{count} pages" /></p>
      <LayoutPages layout={layout} />
    </>
  );
}
