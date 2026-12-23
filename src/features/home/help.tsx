import { Link, useLocation } from "react-router-dom";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, LoadingSkeleton, PageHeader, Section } from "../../components/shared";
import { useBusinessSettings } from "../../services/settings";
import { helpGuidesApi } from "../../services/help-guides";
import { trackingNoticeText } from "../../components/TrackingNotice";
import { useCrmName } from "../../app/crm-name";
import { WhatsNewCard } from "./whats-new";
import { appVersion } from "./changelog-data";
import "./help.css";

// Help & resources: where to do the common jobs, who to ask, and
// the keyboard shortcuts. It replaced the prototype's "Room to grow" page.
// How do I… lists the help guides the person may see, each
// opening its guide page; Admins write them under Manage guides.
export function HelpPage() {
  const permissions = usePermissions();
  const { company, defaults } = useBusinessSettings();
  const crmName = useCrmName();
  const idleMinutes = defaults.idleCutoffMinutes;
  const reach = [company.email, company.phone].filter(Boolean).join(" · ");
  const guides = useResource(["help-guides"], () => helpGuidesApi.list());
  return (
    <>
      <PageHeader pageKey="help.page" title={<T id="help.page.title">Help & resources</T>}>
        {permissions.can("help.manage") && (
          <Button variant="outline" asChild><Link to="/help/guides"><T id="help.page.manage-guides">Manage guides</T></Link></Button>
        )}
      </PageHeader>
      <PageGrid pageKey="help.page">
        {/* what changed in this version, at the top. */}
        <Block id="whats-new" name="What's new" h={8}>
          <WhatsNewCard />
        </Block>
        <Block id="how-to" name="How do I…" h={8}>
          <Section title={<T id="help.how-to.title">How do I…</T>}>
            <ErrorText message={guides.error} />
            {!guides.data ? !guides.error && <LoadingSkeleton />
              : !guides.data.length ? <p className="muted"><T id="help.how-to.empty">No guides yet.</T></p>
              : <ul className="help-links">
                {guides.data.map((guide) => (
                  <li key={guide.id}>
                    <Link to={`/help/guides/${guide.id}`}>
                      <span>{guide.title}</span>
                      <span className="muted">{guide.area}</span>
                    </Link>
                  </li>
                ))}
              </ul>}
          </Section>
        </Block>
        <Block id="contact" name="Who to contact" h={5}>
          <Section title={<T id="help.contact.title">Who to contact</T>}>
            <p className="help-contact">
              <span>{company.name}</span>
              {reach ? <span className="muted">{reach}</span>
                : <span className="muted"><T id="help.contact.ask-admin">Ask your Admin for help.</T></span>}
            </p>
          </Section>
        </Block>
        {/* what the app records about how it is used: the tracking notice's words. */}
        <Block id="tracking" name="Time tracking and usage" h={5}>
          <Section title={<T id="help.tracking.title">Time tracking and usage</T>}>
            <p className="muted">{trackingNoticeText(idleMinutes, crmName)}</p>
          </Section>
        </Block>
        <Block id="shortcuts" name="Shortcuts" h={5}>
          <Section title={<T id="help.shortcuts.title">Shortcuts</T>}>
            <ul className="help-shortcuts">
              {/* eslint-disable-next-line live-copy/no-literal-text -- key names on the keyboard, never edited */}
              <li><kbd>Ctrl</kbd> <kbd>K</kbd> <T id="help.shortcuts.search">search anything</T></li>
              {/* eslint-disable-next-line live-copy/no-literal-text -- a key name on the keyboard, never edited */}
              <li><kbd>Esc</kbd> <T id="help.shortcuts.close">close a drawer</T></li>
            </ul>
          </Section>
        </Block>
      </PageGrid>
      {/* the version this site runs. */}
      <p className="help-version muted">
        <T id="help.page.version" values={{ version: appVersion }}>{"{crmName} version {version}"}</T>
      </p>
    </>
  );
}

// Any address no page answers, and an Admin's own tab that no
// longer exists: it says which address was tried and goes back to the dashboard.
export function NotFoundPage() {
  const location = useLocation();
  return (
    <>
      <PageHeader pageKey="not-found.page" title={<T id="not-found.page.title">Page not found</T>} />
      <PageGrid pageKey="not-found.page">
        <Block id="content" name="Page not found" h={6}>
          <div className="not-found">
            <span className="not-found-mark" aria-hidden="true">?</span>
            <p className="muted">
              <T id="not-found.page.message" values={{ address: <code>{location.pathname}</code> }}>
                {"Nothing lives at {address}. It may have moved or been removed."}
              </T>
            </p>
            <Button asChild>
              <Link to="/"><T id="not-found.page.back">Back to dashboard</T></Link>
            </Button>
          </div>
        </Block>
      </PageGrid>
    </>
  );
}
