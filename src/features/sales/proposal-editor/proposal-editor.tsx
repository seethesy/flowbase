import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { FilePlus2 } from "lucide-react";
import { EditorContent, useEditor } from "@tiptap/react";
import { proposalPath, proposalUploadRefusal, uploadableProposalStages, type ProposalVersion } from "../../../../shared/proposals";
import { useResource } from "../../../app/useResource";
import { usePermissions } from "../../../app/permissions";
import { T } from "../../../app/copy";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { Button, EmptyState, ErrorText, LoadingSkeleton, PageHeader } from "../../../components/shared";
import { usePhone } from "../../../components/shared/use-phone";
import { proposalsApi } from "../../../services/proposals";
import { readDocx } from "../../documents/export/docx-reader";
import { fetchFile } from "../../documents/export/download";
import { documentExtensions, headerExtensions } from "./extensions";
import { modelToTiptap } from "./tiptap-doc";
import { StructuredEditor } from "../structured-editor/structured-editor";
import "./proposal-editor.css";

// `/proposals/:id/edit`. FLOW-517: New from template, or a version made in the
// structured editor, opens the structured editor. FLOW-523: a Word version (an
// upload or a FLOW-377 draft) opens read-only in the FLOW-401 document view,
// with New from template for whoever may upload a version. FLOW-742: a proposal
// with no version opens the structured editor from the default template.

export function ProposalEditorPage() {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const { actor, can } = usePermissions();
  // FLOW-846: on a phone the structured editor's own header names the
  // proposal, and the top bar's back arrow leads back to it.
  const phone = usePhone();
  const detail = useResource(["proposal", id], () => proposalsApi.get(id));
  const version = detail.data?.versions.find((one) => one.current);
  // FLOW-742: a proposal with no version yet starts from the default template,
  // filled from the event, as New from template does.
  const fresh = params.get("new") === "template" || (Boolean(detail.data) && !version);
  if (fresh || version?.structured)
    return (
      <>
        {!phone && (
          <PageHeader pageKey="proposals.editor"
            title={detail.data ? <T id="proposal-editor.page.title" values={{ title: detail.data.title }}>{"Edit {title}"}</T> : <T id="proposal-editor.page.loading-title">Edit proposal</T>}
            subtitle={fresh
              ? <T id="structured-editor.page.subtitle-new">From the default proposal template. Saving makes a new version.</T>
              : version ? <T id="proposal-editor.page.subtitle" values={{ number: version.number }}>{"From version {number}. Saving makes a new version."}</T> : undefined}>
            {detail.data && (
              <Button variant="outline" asChild>
                <Link to={proposalPath(id)}><T id="proposal-editor.page.back">Back to the proposal</T></Link>
              </Button>
            )}
          </PageHeader>
        )}
        <PageGrid pageKey="proposals.editor">
          <Block id="document" name="Document" h={30}>
            {detail.error ? <ErrorText message={detail.error} />
              : !detail.data ? <LoadingSkeleton />
              : !can("proposals.write") ? <p role="alert"><T id="proposal-editor.page.no-access">You can't edit proposals.</T></p>
              : !(uploadableProposalStages as readonly string[]).includes(detail.data.stage) ? <p role="alert">{proposalUploadRefusal(detail.data.stage)}</p>
              : <StructuredEditor key={`${fresh}-${version?.id ?? "none"}`} proposalId={id} fresh={fresh} userId={actor?.userId ?? "anonymous"} />}
          </Block>
        </PageGrid>
      </>
    );
  // FLOW-523 (FLOW-515 A1): a Word version, uploaded or generated, opens
  // read-only. Proposals are edited in the structured editor: New from template.
  const mayStart = can("proposals.write") && !!detail.data && (uploadableProposalStages as readonly string[]).includes(detail.data.stage);
  return (
    <>
      <PageHeader pageKey="proposals.editor"
        title={detail.data ? <T id="proposal-editor.page.title" values={{ title: detail.data.title }}>{"Edit {title}"}</T> : <T id="proposal-editor.page.loading-title">Edit proposal</T>}
        subtitle={version ? <T id="proposal-editor.page.word-subtitle" values={{ number: version.number }}>{"Version {number}, a Word file. Read-only."}</T> : undefined}>
        {detail.data && (
          <Button variant="outline" asChild>
            <Link to={proposalPath(id)}><T id="proposal-editor.page.back">Back to the proposal</T></Link>
          </Button>
        )}
      </PageHeader>
      <PageGrid pageKey="proposals.editor">
        <Block id="document" name="Document" h={30}>
          {detail.error ? <ErrorText message={detail.error} />
            : !detail.data || !version ? <LoadingSkeleton />
            // FLOW-443: a PDF-only version has no Word file to show here.
            : !version.docx ? <EmptyState title={<T id="proposal-editor.page.pdf-only">This version is a PDF</T>}
                description={<T id="proposal-editor.page.pdf-only-hint">Only a Word (.docx) version can be edited in Flowbase. Upload a .docx version to edit it here.</T>} />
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
  const body = useEditor({ extensions: documentExtensions, editable: false, immediatelyRender: true, editorProps: editorProps("Proposal document") });
  const header = useEditor({ extensions: headerExtensions, editable: false, immediatelyRender: true, editorProps: editorProps("Header") });
  const footer = useEditor({ extensions: headerExtensions, editable: false, immediatelyRender: true, editorProps: editorProps("Footer") });

  useEffect(() => {
    let live = true;
    fetchFile(docx.url)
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
  }, [docx.url, body, header, footer]);

  return (
    <div className="doc-editor">
      <div role="note" className="doc-editor-readonly">
        <p><T id="proposal-editor.word.read-only">This version is a Word file, so it's read-only here. To change the proposal, start a new version from the proposal template.</T></p>
        {mayStart && (
          <Button asChild>
            <Link to={`/proposals/${proposalId}/edit?new=template`}><FilePlus2 size={14} aria-hidden /><T id="proposal-page.toolbar.new-from-template">New from template</T></Link>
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
