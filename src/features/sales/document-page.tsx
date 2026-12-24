import { useEffect, useRef, useState, type ReactNode } from "react";
import { ExternalLink, Printer } from "lucide-react";
import { formatBusinessDateTime } from "../../../shared/time";
import { T } from "../../app/copy";
import { LoadMore } from "../../app/paging";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { Button, ErrorText, Section } from "../../components/shared";
import { PlaceholderRegion } from "../../components/shared/loading";
import { PrintBusy } from "../../components/print/print-document";
import { usePdfActions, type PdfFile } from "../../components/print/pdf-actions";
import "./document-page.css";

// What the Proposal and BEO pages share, so they look and behave the same: the
// Document card and the Change log. The facts their At a glance starts with are
// in ../common/record-facts.tsx, shared with the lead and event pages.

// True once the element has scrolled into view (and stays true), so a heavy
// preview loads only when it is seen.
export function useInView<E extends Element>(): [React.RefObject<E | null>, boolean] {
  const ref = useRef<E>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const element = ref.current;
    if (seen || !element) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
    }, { rootMargin: "200px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [seen]);
  return [ref, seen];
}

// The Document card: the document's pages, with "Page 1 of N", Edit, Open PDF,
// Print and the page's own buttons in its title bar. Edit sits here, not in the
// page header (record-header.tsx names the exception). `onSeen` says when the card
// is first in view, so the page loads the document only then.
export function DocumentCard({ edit, file, pages, actions, onSeen, children }: {
  // The page's Edit, a <LayoutItem>; left out for whoever can't edit.
  edit?: ReactNode;
  // Its PDF: the link once it is made, and the file itself, waited for. Null
  // while there is no document yet, which has nothing to open or print.
  file: { url: string | null; ready: () => Promise<PdfFile> } | null;
  pages: number;
  // Buttons after Print, each a <LayoutItem>.
  actions?: ReactNode;
  onSeen?: () => void;
  children: ReactNode;
}) {
  const [ref, seen] = useInView<HTMLDivElement>();
  useEffect(() => { if (seen) onSeen?.(); }, [seen, onSeen]);
  const pdf = usePdfActions(() => file ? file.ready() : Promise.reject(new Error("There is no document yet.")));
  const openPdf = <><ExternalLink size={14} aria-hidden /><T id="document-page.document.open-pdf">Open PDF</T></>;
  return (
    <Section title={<T id="document-page.document.title">Document</T>} action={<>
      {pages > 0 && <small className="document-card-pages" data-testid="document-pages"><T id="document-page.document.pages" values={{ pages }}>{"Page 1 of {pages}"}</T></small>}
      {edit}
      {file && <LayoutItem id="document-page.document.open-pdf" name="Open PDF">
        {file.url
          ? <Button variant="outline" asChild><a href={file.url} target="_blank" rel="noreferrer">{openPdf}</a></Button>
          : <Button variant="outline" aria-busy={pdf.opening || undefined} onClick={() => void pdf.open()}>{openPdf}</Button>}
      </LayoutItem>}
      {file && <LayoutItem id="document-page.document.print" name="Print">
        <Button variant="outline" aria-busy={pdf.printing || undefined} onClick={() => void pdf.print()}>
          {pdf.printing ? <PrintBusy /> : <Printer size={14} aria-hidden />}<T id="document-page.document.print">Print</T>
        </Button>
      </LayoutItem>}
      {actions}
    </>}>
      <div className="document-card-waiting" aria-live="polite">
        {pdf.opening && <p><T id="document-page.document.opening">The PDF opens in its new tab as soon as it's ready.</T></p>}
        {pdf.preparing && <p><T id="document-page.document.preparing-print">The document prints as soon as it's ready.</T></p>}
      </div>
      <ErrorText message={pdf.error} />
      <div ref={ref}>{children}</div>
    </Section>
  );
}

// An empty sheet the size of a page, in its place while the pages are on their way.
export function DocumentLoading() {
  return <PlaceholderRegion kind="card"><div className="document-sheet-placeholder" /></PlaceholderRegion>;
}

// Why the document can't be shown, and Try again.
export function DocumentFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="document-card-failed">
      <ErrorText message={message} />
      <Button variant="outline" onClick={onRetry}><T id="document-page.document.try-again">Try Again</T></Button>
    </div>
  );
}

export type ChangeLogEntry = { id: string; at: string; who: string | null; text: ReactNode };

const ENTRIES_SHOWN = 5;

// A record's changes, newest first, with when and who: the latest few open, and
// Show more for the rest.
export function ChangeLog({ entries }: { entries: ChangeLogEntry[] }) {
  const [all, setAll] = useState(false);
  const sorted = [...entries].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return (
    <>
      {sorted.length ? (
        <ul className="document-change-log" aria-label="Change Log">
          {sorted.slice(0, all ? undefined : ENTRIES_SHOWN).map((entry) => (
            <li key={entry.id}>
              <span>{entry.text}</span>
              <small>{formatBusinessDateTime(entry.at)} · {entry.who || <T id="document-page.change-log.someone">Someone</T>}</small>
            </li>
          ))}
        </ul>
      ) : <p className="muted"><T id="document-page.change-log.empty">No changes yet.</T></p>}
      <LoadMore list={{ hasMore: !all && sorted.length > ENTRIES_SHOWN, loadingMore: false, loadMore: () => setAll(true) }}
        label={<T id="document-page.change-log.show-more">Show More</T>} />
    </>
  );
}

export function ChangeLogCard({ entries }: { entries: ChangeLogEntry[] }) {
  return (
    <Section title={<T id="document-page.change-log.title">Change Log</T>}>
      <ChangeLog entries={entries} />
    </Section>
  );
}
