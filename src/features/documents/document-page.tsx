import { confirmDeleteDocument } from "./confirm-delete";
import { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { Download, Upload } from "lucide-react";
import { Button, EmptyState, ErrorText, LoadingSkeleton, PageHeader } from "../../components/shared";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { TrailBackLink } from "../../app/navigation-trail";
import { useResource } from "../../app/useResource";
import { usePermissions } from "../../app/permissions";
import { T, useCopy } from "../../app/copy";
import { documentsApi, uploadDocument } from "../../services/documents";
import { STORAGE_UNREACHABLE, StorageUnreachableError } from "../../services/attachments";
import { documentTypeLabels, type Document } from "../../../shared/documents";
import { proposalPath } from "../../../shared/proposals";
import { DOCX_TYPE } from "../../../shared/proposals";
import { fetchFile } from "./export/download";
import { docxToPdf } from "./export/html-pdf";
import { ProposalPdfView, type ProposalPdf } from "../sales/proposal-pdf-view";
import { sizeText } from "./documents";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { formatBusinessDate } from "../../../shared/time";
import "../sales/proposal-page.css";
import "./documents.css";

// A document's own page (/documents/:id), opened from the Documents
// panel's Open. The file fills the page: a PDF inline, every page; an image; a
// Word file drawn as a PDF in the browser. Other types say so and
// offer Download. Opening never downloads: Download is a button.
// Download, Upload new version and Delete, with earlier versions in a
// folded History card. A proposal opens its proposal page instead.
export function DocumentPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const unreachable = useCopy("documents.upload.storage-unreachable", STORAGE_UNREACHABLE);
  const detail = useResource(["document", id], () => documentsApi.get(id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const uploadInput = useRef<HTMLInputElement>(null);
  const back = <TrailBackLink to="/documents"><T id="documents.page.back">← Back</T></TrailBackLink>;
  if (detail.error) return <>{back}<ErrorText message={detail.error} /></>;
  if (!detail.data) return <LoadingSkeleton />;
  const document = detail.data;
  if (document.proposalId) return <Navigate replace to={proposalPath(document.proposalId)} />;
  const current = document.versions[0];
  const writable = can("attachments.write");
  const uploadVersion = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      await uploadDocument(file, { name: document.name, docType: document.docType, recordType: document.recordType,
        recordId: document.recordId, documentId: document.id });
      detail.reload();
    } catch (cause) {
      setError(cause instanceof StorageUnreachableError ? unreachable : cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!(await confirmDeleteDocument())) return;
    setBusy(true);
    setError("");
    try {
      await documentsApi.archive(document.id);
      // Documents shows the Undo for it.
      navigate(`/documents?deleted=${encodeURIComponent(document.id)}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setBusy(false);
    }
  };
  return (
    <>
      {back}
      <PageHeader pageKey="documents.detail" title={current?.fileName ?? document.name}
        subtitle={<>{documentTypeLabels[document.docType]} · {sizeText(current?.size ?? 0)}</>}>
        {current?.downloadUrl && (
          <Button variant="outline" asChild>
            <a href={current.downloadUrl}><Download size={14} aria-hidden /><T id="documents.page.download">Download</T></a>
          </Button>
        )}
        {writable && !document.protected && <>
          {/* the button and its hidden file input move together. */}
          <LayoutItem id="documents.page.new-version" name="Upload new version">
          <Button variant="outline" disabled={busy} onClick={() => uploadInput.current?.click()}>
            <Upload size={14} aria-hidden /><T id="documents.page.new-version">Upload new version</T>
          </Button>
          <input hidden ref={uploadInput} type="file" aria-label="Upload new version"
            accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.heic"
            onChange={(event) => { const picked = event.target.files?.[0]; event.target.value = ""; void uploadVersion(picked); }} />
          </LayoutItem>
          <Button variant="destructive" disabled={busy} onClick={() => void remove()}><T id="documents.page.delete">Delete</T></Button>
        </>}
      </PageHeader>
      <ErrorText message={error} />
      <PageGrid pageKey="documents.detail">
        <Block id="preview" name="Preview" w={12} h={30}>
          {current ? <DocumentPreview key={current.id} document={document} version={current} />
            : <EmptyState title={<T id="documents.page.no-file">No file</T>} description={<T id="documents.page.no-file-hint">This document has no uploaded file.</T>} />}
        </Block>
        <Block id="history" name="History" w={12} h={6}>
          <details className="document-history">
            <summary><T id="documents.page.history" values={{ count: document.versions.length }}>{"History ({count} versions)"}</T></summary>
            <ul>{document.versions.map((version) => <li key={version.id}>
              <T id="documents.page.version" values={{ number: version.number, name: version.fileName }}>{"Version {number}: {name}"}</T>
              {" · "}{sizeText(version.size)}{" · "}{formatBusinessDate(version.createdAt)}
              {version.uploaderName && <> · {version.uploaderName}</>}
              {version.downloadUrl && <>{" · "}<a href={version.downloadUrl} aria-label={`Download version ${version.number}`}><T id="documents.page.version-download">Download</T></a></>}
            </li>)}</ul>
          </details>
        </Block>
      </PageGrid>
    </>
  );
}

const isDocx = (version: Document["versions"][number]) =>
  version.contentType === DOCX_TYPE || /\.docx$/i.test(version.fileName);

function DocumentPreview({ document, version }: { document: Document; version: Document["versions"][number] }) {
  const [pdf, setPdf] = useState<ProposalPdf | null>(null);
  const [error, setError] = useState("");
  const pdfLike = version.contentType === "application/pdf" || isDocx(version);
  // The signed link changes on every reload; the version's file doesn't.
  const url = useRef(version.url);
  url.current = version.url;
  useEffect(() => {
    if (!pdfLike || !url.current) return;
    let live = true;
    let objectUrl = "";
    (async () => {
      const file = await fetchFile(url.current!);
      const blob = version.contentType === "application/pdf" ? file : await docxToPdf(file);
      objectUrl = URL.createObjectURL(blob);
      if (live) setPdf({ blob, url: objectUrl, fileName: version.fileName });
      else URL.revokeObjectURL(objectUrl);
    })().catch(() => { if (live) setError("This file couldn't be shown. Download it instead."); });
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [pdfLike, version.id, version.contentType, version.fileName]);
  if (version.contentType.startsWith("image/") && version.url)
    return <img className="document-page-image" src={version.url} alt={document.name} />;
  if (!pdfLike || !version.url)
    return <div className="document-page-unavailable">
      <p><T id="documents.page.no-preview">Preview not available for this file type.</T></p>
      {version.downloadUrl && <Button variant="outline" asChild>
        <a href={version.downloadUrl}><Download size={14} aria-hidden /><T id="documents.page.download">Download</T></a>
      </Button>}
    </div>;
  return <ProposalPdfView pdf={pdf} error={error} loading={!pdf && !error} label="Document PDF"
    loadingLabel={<T id="documents.page.loading">Loading document…</T>} />;
}
