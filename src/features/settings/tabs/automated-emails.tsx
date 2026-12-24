import { useId, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { FlaskConical, MailCheck, MailWarning, Send } from "lucide-react";
import type { AutomatedEmails, AutomatedEmailsPatch, ClientEmailKind, ClientEmailSetup } from "../../../../shared/client-emails";
import { T } from "../../../app/copy";
import { LayoutItem } from "../../../app/live-edit/layout-row";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import type { CodeColumns } from "../../../app/live-edit/layout-state";
import { OWN_SOUND } from "../../../app/sounds";
import { useResource } from "../../../app/useResource";
import { Button, ErrorText, LoadingSkeleton, Section, showToast } from "../../../components/shared";
import { RoundCheck } from "../../../components/ui/round-check";
import { clientEmailsApi } from "../../../services/client-emails";
import { messageOf } from "./common";
import { emailTemplateEditLink } from "./email-templates";
import "./automated-emails.css";

// Company settings › Templates › Automated emails, for the people who keep the
// company's email templates (email_templates.manage): what the app sends to
// clients by itself. A line on how sending is set up, then one card per email
// with its switch, when it is sent, the company template it uses (a link to
// that template's editor) and Send me a test, which goes to the signed-in
// person only. Inquiry received also has a switch per inquiry source. A switch
// saves as it is pressed: it shows its new state at once, and a toast says
// Saved once the server has it.

// Where the steps to set up client sending are written.
const SETUP_STEPS = "https://github.com/seethesy/Flowbase/blob/main/docs/features/notifications.md#client-email-setup";

// A switch's sound is its save's (the Saved toast's), not a press's.
const ownSound = { [OWN_SOUND]: "" };

const columns: CodeColumns = { above: ["status"], columns: [["inquiry-received"], ["proposal-delivery"]] };

export function AutomatedEmailsPage() {
  const emails = useResource(["automated-emails"], clientEmailsApi.automated);
  const [error, setError] = useState("");
  const sourcesHeading = useId();
  // Saves under way: the answer of the last one to finish is what shows.
  const saving = useRef(0);
  const save = async (patch: AutomatedEmailsPatch, shown: (now: AutomatedEmails) => AutomatedEmails) => {
    setError("");
    saving.current += 1;
    emails.update(shown);
    try {
      const saved = await clientEmailsApi.saveAutomated(patch);
      saving.current -= 1;
      if (saving.current === 0) emails.replace(saved);
      showToast({ check: true, lead: <T id="settings.automated-emails.saved">Saved</T> });
    } catch (cause) {
      saving.current -= 1;
      setError(messageOf(cause));
      // Back to what the server has.
      emails.reload();
    }
  };
  if (emails.error) return <ErrorText message={emails.error} />;
  if (!emails.data) return <LoadingSkeleton />;
  const { setup, inquiryReceived, proposalDelivery } = emails.data;
  const ready = setup.state !== "not_set_up";
  return (
    <PageGrid pageKey="settings.automated-emails" columns={columns}>
      <Block id="status" name="Sending status" h={3} fold={false}>
        <SetupStatus setup={setup} />
        <ErrorText message={error} />
      </Block>
      <Block id="inquiry-received" name="Inquiry received" h={14}>
        <Section title={<T id="settings.automated-emails.inquiry.title">Inquiry received</T>}>
          <label className="settings-switch">
            <RoundCheck role="switch" {...ownSound} checked={inquiryReceived.enabled}
              onChange={(event) => {
                const enabled = event.target.checked;
                void save({ inquiryReceived: { enabled } }, (now) => ({ ...now, inquiryReceived: { ...now.inquiryReceived, enabled } }));
              }} />
            <span><T id="settings.automated-emails.inquiry.switch">Send inquiry received emails</T></span>
          </label>
          <p className="settings-hint automated-email-when">
            <T id="settings.automated-emails.inquiry.when">Sent once when a new inquiry arrives from an allowed source with an email address.</T>
          </p>
          <TemplateLine template={inquiryReceived.template} />
          <LayoutItem id="settings.automated-emails.inquiry.test" name="Send me a test">
            <TestSend kind="inquiry_received" ready={ready} />
          </LayoutItem>
          <div className="automated-email-sources" role="group" aria-labelledby={sourcesHeading}>
            <h3 id={sourcesHeading}><T id="settings.automated-emails.inquiry.sources">Sources</T></h3>
            <ul>
              {inquiryReceived.sources.map((source) => (
                <li key={source.key}>
                  <label className="settings-switch">
                    <RoundCheck role="switch" {...ownSound} checked={source.enabled}
                      onChange={(event) => {
                        const enabled = event.target.checked;
                        void save({ inquiryReceived: { sources: { [source.key]: enabled } } }, (now) => ({
                          ...now,
                          inquiryReceived: {
                            ...now.inquiryReceived,
                            sources: now.inquiryReceived.sources.map((one) => (one.key === source.key ? { ...one, enabled } : one)),
                          },
                        }));
                      }} />
                    <span>{source.label}</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        </Section>
      </Block>
      <Block id="proposal-delivery" name="Proposal delivery" h={8}>
        <Section title={<T id="settings.automated-emails.proposal.title">Proposal delivery</T>}>
          <label className="settings-switch">
            <RoundCheck role="switch" {...ownSound} checked={proposalDelivery.enabled}
              onChange={(event) => {
                const enabled = event.target.checked;
                void save({ proposalDelivery: { enabled } }, (now) => ({ ...now, proposalDelivery: { ...now.proposalDelivery, enabled } }));
              }} />
            <span><T id="settings.automated-emails.proposal.switch">Send proposal delivery emails</T></span>
          </label>
          <p className="settings-hint automated-email-when">
            <T id="settings.automated-emails.proposal.when">Sent only when a salesperson presses Send proposal.</T>
          </p>
          <TemplateLine template={proposalDelivery.template} />
          <LayoutItem id="settings.automated-emails.proposal.test" name="Send me a test">
            <TestSend kind="proposal_sent" ready={ready} />
          </LayoutItem>
        </Section>
      </Block>
    </PageGrid>
  );
}

// How sending is set up, in the words of setupStatusLine (shared/client-emails.ts):
// live (the sender and the shared inbox), test mode, or not set up, which also
// says nothing is sent yet and links the setup steps.
function SetupStatus({ setup }: { setup: ClientEmailSetup }) {
  const lines: Record<ClientEmailSetup["state"], { icon: ReactNode; text: ReactNode }> = {
    live: {
      icon: <MailCheck size={16} aria-hidden />,
      text: <T id="settings.automated-emails.status.live" values={{ from: setup.from, copyTo: setup.copyTo }}>{"Sending from {from} · copies to {copyTo}"}</T>,
    },
    test: {
      icon: <FlaskConical size={16} aria-hidden />,
      text: <T id="settings.automated-emails.status.test">Test mode: emails go only to the shared inbox</T>,
    },
    not_set_up: {
      icon: <MailWarning size={16} aria-hidden />,
      text: <T id="settings.automated-emails.status.not-set-up">Not set up yet</T>,
    },
  };
  const line = lines[setup.state];
  return (
    <div className="automated-emails-status" data-setup={setup.state}>
      <p className="automated-emails-status__line">{line.icon}<strong>{line.text}</strong></p>
      {setup.state === "not_set_up" && <>
        <p className="automated-emails-status__note">
          <T id="settings.automated-emails.status.nothing-sent">Nothing is sent until client email is set up. You can still change the switches.</T>
        </p>
        <p className="automated-emails-status__note">
          <a href={SETUP_STEPS} target="_blank" rel="noreferrer"><T id="settings.automated-emails.status.setup-steps">Client email setup</T></a>
        </p>
      </>}
    </div>
  );
}

// The company template an email sends: its name opens its editor in the
// Templates sub-tab.
function TemplateLine({ template }: { template: { id: string; name: string } | null }) {
  return (
    <p className="automated-email-template">
      {template
        ? <T id="settings.automated-emails.template" values={{ name: <Link to={emailTemplateEditLink(template.id)}>{template.name}</Link> }}>{"Template: {name}"}</T>
        : <T id="settings.automated-emails.template-missing">Its template is missing.</T>}
    </p>
  );
}

// Send me a test: the template with sample values, to the signed-in person
// only. It says where the test went, or why it wasn't sent; it can't be
// pressed until client email is set up.
function TestSend({ kind, ready }: { kind: ClientEmailKind; ready: boolean }) {
  const [state, setState] = useState({ busy: false, to: "", error: "" });
  const why = useId();
  const send = async () => {
    setState({ busy: true, to: "", error: "" });
    try {
      const sent = await clientEmailsApi.sendTest(kind);
      setState({ busy: false, to: sent.to, error: "" });
    } catch (cause) {
      setState({ busy: false, to: "", error: messageOf(cause) });
    }
  };
  return (
    <div className="automated-email-test">
      <Button variant="outline" disabled={!ready || state.busy} aria-describedby={ready ? undefined : why} onClick={() => void send()}>
        <Send size={14} aria-hidden /><T id="settings.automated-emails.send-test">Send me a test</T>
      </Button>
      {!ready && <span id={why} className="muted"><T id="settings.automated-emails.test-needs-setup">Set up client email to send a test.</T></span>}
      {state.to && <span role="status"><T id="settings.automated-emails.test-sent" values={{ to: state.to }}>{"Test sent to {to}"}</T></span>}
      <ErrorText message={state.error} />
    </div>
  );
}
