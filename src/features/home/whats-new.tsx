import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Search } from "lucide-react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { T, useCopy } from "../../app/copy";
import { useCrmName } from "../../app/crm-name";
import { withCrmName } from "../../../shared/crm-name";
import { Button, EmptyState, PageHeader, SearchInput, Section, Select } from "../../components/shared";
import { changeAreas, filterChangelog, groupByKind, type ChangeArea, type ChangeEntry, type ChangeKind } from "../../../shared/changelog";
import { appVersion, changelog, releaseDate, runningRelease } from "./changelog-data";
import "./help.css";

// What's new: the released changelog in Help. Entries show
// their plain sentence, area and page link; their FLOW keys never show.

const kindLabels: Record<ChangeKind, ReactNode> = {
  New: <T id="help.whats-new.kind.new">New</T>,
  Improved: <T id="help.whats-new.kind.improved">Improved</T>,
  Fixed: <T id="help.whats-new.kind.fixed">Fixed</T>,
};

// One version's entries, grouped New, Improved, Fixed.
export function ChangeGroups({ entries }: { entries: ChangeEntry[] }) {
  const crmName = useCrmName();
  return (
    <div className="change-groups">
      {groupByKind(entries).map((group) => (
        <div key={group.kind} className="change-group">
          <h3 className="change-kind">{kindLabels[group.kind]}</h3>
          <ul className="change-list">
            {group.entries.map((entry, index) => (
              <li key={index}>
                <span className="change-text">{withCrmName(entry.text, crmName)}</span>
                <span className="change-meta">
                  <span className="status-pill status-pill--neutral change-area">{entry.area}</span>
                  {entry.link && (
                    <Link className="change-link tap-target" to={entry.link}>
                      <T id="help.whats-new.open">Open</T>
                      <ArrowUpRight size={12} aria-hidden="true" />
                    </Link>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

// The card at the top of Help & resources.
export function WhatsNewCard() {
  const release = runningRelease;
  return (
    <Section title={<T id="help.whats-new.title">What's New</T>}>
      <div className="whats-new">
        {release ? (
          <>
            <p className="whats-new-version muted">
              <span className="status-pill status-pill--success">
                <T id="help.whats-new.version" values={{ version: release.version }}>{"Version {version}"}</T>
              </span>
              <T id="help.whats-new.updated" values={{ date: releaseDate(release.date) }}>{"Updated {date}"}</T>
            </p>
            <ChangeGroups entries={release.entries} />
          </>
        ) : (
          <p className="muted"><T id="help.whats-new.none">No changes are listed yet.</T></p>
        )}
        <div>
          <Button variant="outline" asChild>
            <Link to="/help/changelog"><T id="help.whats-new.see-all">See All Versions</T></Link>
          </Button>
        </div>
      </div>
    </Section>
  );
}

// Every released version, newest first, with a search box and an area filter.
export function ChangelogPage() {
  const [search, setSearch] = useState("");
  const [area, setArea] = useState("");
  const searchPlaceholder = useCopy("help-changelog.page.search.placeholder", "Search changes");
  const versions = filterChangelog(changelog, { search, area: (area || null) as ChangeArea | null });
  const filtered = Boolean(search.trim() || area);
  return (
    <>
      <PageHeader pageKey="help-changelog.page" title={<T id="help-changelog.page.title">What's New</T>} />
      <PageGrid pageKey="help-changelog.page">
        <Block id="versions" name="Versions" h={12}>
          <Section title={<T id="help-changelog.page.versions">Every Version</T>}>
            <div className="changelog">
              <div className="changelog-filters">
                <SearchInput value={search} onChange={setSearch} clearOnEscape placeholder={searchPlaceholder} copyId="help-changelog.page.search.placeholder" />
                <Select label="Areas" value={area} onChange={setArea} options={[...changeAreas]} />
              </div>
              {versions.length ? versions.map((release, index) => (
                <details key={release.version} className="changelog-version" open={index === 0 || filtered}>
                  <summary className="tap-target">
                    <span className="changelog-version-name">
                      <T id="help-changelog.page.version" values={{ version: release.version }}>{"Version {version}"}</T>
                    </span>
                    <span className="muted">{releaseDate(release.date)}</span>
                    {release.version === appVersion && (
                      <span className="status-pill status-pill--success"><T id="help-changelog.page.current">You're on this</T></span>
                    )}
                  </summary>
                  <ChangeGroups entries={release.entries} />
                </details>
              )) : (
                <EmptyState icon={Search} title={<T id="help-changelog.page.empty">No changes match.</T>} />
              )}
            </div>
          </Section>
        </Block>
      </PageGrid>
    </>
  );
}
