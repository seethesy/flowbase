import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { FilePlus2 } from "lucide-react";
import { EditorContent, useEditor } from "@tiptap/react";
import { lostLeadRefusal, proposalPath, takesNewVersions, type ProposalVersion } from "../../../../shared/proposals";
import { useResource } from "../../../app/useResource";
import { usePermissions } from "../../../app/permissions";
import { T } from "../../../app/copy";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { Button, ErrorText, LoadingSkeleton, PageHeader } from "../../../components/shared";
import { usePhone } from "../../../components/shared/use-phone";
import { proposalsApi } from "../../../services/proposals";
import { readDocx } from "../../documents/export/docx-reader";
import { fetchFile } from "../../documents/export/download";
import { documentExtensions, headerExtensions } from "./extensions";
import { modelToTiptap } from "../../../../shared/tiptap-doc";
import { StructuredEditor } from "../structured-editor/structured-editor";
import "./proposal-editor.css";

// `/proposals/:id/edit`. New from template, or a version made in the
// structured editor, opens the structured editor; so does an imported PDF,
// read into it (structured-editor/pdf-import.tsx). A Word version (an
// upload or a draft) opens read-only in the document view,
// with New from template for whoever may upload a version. A proposal
// with no version opens the structured editor from the default template.

export function ProposalEditorPage() {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const { actor, can } = usePermissions();
  // On a phone the structured editor's own header names the
  // proposal, and the top bar's back arrow leads back to it.
  const phone = usePhone();
  const detail = useResource(["proposal", id], () => proposalsApi.get(id), {
    // The files' links expire; they are renewed before they do.
    expiresAt: (data) => data.urlsExpireAt,
  });
  const version = detail.data?.versions.find((one) => one.current);
  // A proposal with no version yet starts from the default template,
  // filled from the event, as New from template does.
  const fresh = params.get("new") === "template" || (Boolean(detail.data) && !version);
  // An imported version with no Word file: its PDF is read into the editor.
  const pdf = !fresh && version && !version.structured && !version.docx ? version : undefined;
  if (fresh || version?.structured || pdf)
    return (
      <>
        {!phone && (
          <PageHeader pageKey="proposals.editor"
            title={detail.data ? <T id="proposal-editor.page.title" values={{ title: detail.data.title }}>{"Edit {title}"}</T> : <T id="proposal-editor.page.loading-title">Edit Proposal</T>}
            subtitle={fresh
              ? <T id="structured-editor.page.subtitle-new">From the default proposal template. Saving makes a new version.</T>
              : version ? <T id="proposal-editor.page.subtitle" values={{ number: version.number }}>{"From version {number}. Saving makes a new version."}</T> : undefined}>
            {detail.data && (
              <Button variant="outline" asChild>
                <Link to={proposalPath(id)}><T id="proposal-editor.page.back">Back to the Proposal</T></Link>
              </Button>
            )}
          </PageHeader>
        )}
        <PageGrid pageKey="proposals.editor">
          <Block id="document" name="Document" h={30}>
            {detail.error ? <ErrorText message={detail.error} />
              : !detail.data || detail.renewing ? <LoadingSkeleton />
              : !can("proposals.write") ? <p role="alert"><T id="proposal-editor.page.no-access">You can't edit proposals.</T></p>
              : !takesNewVersions(detail.data.leadStatus) ? <p role="alert">{lostLeadRefusal}</p>
              : <StructuredEditor key={`${fresh}-${version?.id ?? "none"}`} proposalId={id} fresh={fresh} pdf={pdf} userId={actor?.userId ?? "anonymous"} />}
          </Block>
        </PageGrid>
      </>
    );
  // A Word version, uploaded or generated, opens
  // read-only. Proposals are edited in the structured editor: New from template.
  const mayStart = can("proposals.write") && !!detail.data && takesNewVersions(detail.data.leadStatus);
  return (
    <>
      <PageHeader pageKey="proposals.editor"
        title={detail.data ? <T id="proposal-editor.page.title" values={{ title: detail.data.title }}>{"Edit {title}"}</T> : <T id="proposal-editor.page.loading-title">Edit Proposal</T>}
        subtitle={version ? <T id="proposal-editor.page.word-subtitle" values={{ number: version.number }}>{"Version {number}, a Word file. Read-only."}</T> : undefined}>
        {detail.data && (
          <Button variant="outline" asChild>
            <Link to={proposalPath(id)}><T id="proposal-editor.page.back">Back to the Proposal</T></Link>
          </Button>
        )}
      </PageHeader>
      <PageGrid pageKey="proposals.editor">
        <Block id="document" name="Document" h={30}>
          {detail.error ? <ErrorText message={detail.error} />
            : !version?.docx || detail.renewing ? <LoadingSkeleton />
            : <WordVersionView key={version.id} proposalId={id} docx={version.docx} mayStart={mayStart} />}
        </Block>
      </PageGrid>
    </>
  );
}

function WordVersionView({ proposalId, docx, mayStart }: { proposalId: string; docx: NonNullable<ProposalVersion["docx"]>; mayStart: boolean }) {
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const editorProps = (label: string) => ({ attributes: { class: "doc-editor-content", role: "textbox", "aria-multiline": "true", "aria-readonly": "true", "aria-label": label } });
  const body = useEditor({ extensions: documentExtensions, editable: false, immediatelyRender: true, editorProps: editorProps("Proposal Document") });
  const header = useEditor({ extensions: headerExtensions, editable: false, immediatelyRender: true, editorProps: editorProps("Header") });
  const footer = useEditor({ extensions: headerExtensions, editable: false, immediatelyRender: true, editorProps: editorProps("Footer") });

  // The link is renewed while the file stays the same, which is read once.
  const url = useRef(docx.url);
  url.current = docx.url;
  useEffect(() => {
    let live = true;
    fetchFile(url.current)
      .then(readDocx)
      .then(({ model }) => {
        if (!live) return;
        body?.commands.setContent(modelToTiptap(model.body), { emitUpdate: false });
        header?.commands.setContent(modelToTiptap(model.header), { emitUpdate: false });
        footer?.commands.setContent(modelToTiptap(model.footer), { emitUpdate: false });
        setLoaded(true);
      })
      .catch((cause) => { if (live) setError((cause as Error).message); });
    return () => { live = false; };
  }, [body, header, footer]);

  return (
    <div className="doc-editor">
      <div role="note" className="doc-editor-readonly">
        <p><T id="proposal-editor.word.read-only">This version is a Word file, so it's read-only here. To change the proposal, start a new version from the proposal template.</T></p>
        {mayStart && (
          <Button asChild>
            <Link to={`/proposals/${proposalId}/edit?new=template`}><FilePlus2 size={14} aria-hidden /><T id="proposal-page.toolbar.new-from-template">New From Template</T></Link>
          </Button>
        )}
      </div>
      <ErrorText message={error} />
      {!loaded && !error && <LoadingSkeleton />}
      <div className="doc-page theme-light" hidden={!loaded}>
        <div className="doc-page-header" aria-label="Header"><EditorContent editor={header} /></div>
        <EditorContent editor={body} />
        <div className="doc-page-footer" aria-label="Footer"><EditorContent editor={footer} /></div>
      </div>
    </div>
  );
}
