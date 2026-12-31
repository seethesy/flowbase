import { useState, type ReactNode } from "react";
import { useBackState } from "../../../app/back-state";
import { Plural, T } from "../../../app/copy";
import type { useResource } from "../../../app/useResource";
import { Button, ErrorText, LoadingSkeleton, Section } from "../../../components/shared";
import { request } from "../../../services/core";
import { jobSchema } from "../../../../shared/api";
import type { SystemStatus } from "../../../../shared/system-health";
import { formatBusinessDateTime } from "../../../../shared/time";
import "./system-status.css";

const date = (value: string | null | undefined) => value ? formatBusinessDateTime(value) : "—";
function Row({ name, attention, children }: { name: ReactNode; attention: boolean; children: ReactNode }) {
  return <div className="system-status-row" data-attention={attention}>
    <strong>{name}</strong><div>{children}</div>
  </div>;
}
export function SystemStatusCard({ resource }: { resource: ReturnType<typeof useResource<SystemStatus>> }) {
  // Kept for the page visit, so the failed jobs stay shown when the card
  // re-renders for the page editor (or Back returns here).
  const [open, setOpen] = useBackState("settings.system-status.failed-open", false);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [error, setError] = useState("");
  const status = resource.data;
  const retry = async (id: string) => {
    setRetrying(id); setError("");
    try { await request(jobSchema, `/api/admin/jobs/${id}/retry`, "POST"); await resource.refresh(); }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setRetrying(null); }
  };
  let addressOk = false;
  try { addressOk = Boolean(status?.appUrl && new URL(status.appUrl).origin === window.location.origin); } catch { /* Invalid configured address needs attention. */ }
  const attention = status ? [!addressOk, status.database !== "reachable", !status.jobs || status.jobs.status === "stalled" || status.jobs.failed > 0,
    !status.storage, !status.backup || status.backup.missed, !status.backup?.restore || status.backup.restore.result !== "passed", !status.email.configured].filter(Boolean).length : 0;
  return <Section title={<T id="settings.system.title">System Status</T>}>
    <div className="system-status-card">
      <div className="system-status-actions">
        {status && <span><T id="settings.system.checked" values={{ time: date(status.checkedAt) }}>{"Checked {time}"}</T></span>}
        {attention > 0 && <span className="error-message"><T id="settings.system.attention" values={{ count: attention }}>{"{count} need attention"}</T></span>}
        <Button variant="outline" disabled={resource.loading || resource.refreshing} onClick={resource.reload}><T id="settings.system.check">Check Now</T></Button>
      </div>
      <ErrorText message={error || resource.error} />
      {!status ? <LoadingSkeleton /> : <>
        <Row name={<T id="settings.system.web">Web Address</T>} attention={!addressOk}>{status.appUrl ?? "—"}</Row>
        <Row name={<T id="settings.system.database">Database</T>} attention={status.database !== "reachable"}>
          {status.database === "reachable" ? <T id="settings.system.reachable">Reachable</T> : <T id="settings.system.unreachable">Unreachable</T>}
          <p><T id="settings.system.version" values={{ version: status.version, time: date(status.deployedAt) }}>{"Version {version} · deployed {time}"}</T></p>
        </Row>
        <Row name={<T id="settings.system.jobs">Background Jobs</T>} attention={!status.jobs || status.jobs.status === "stalled" || status.jobs.failed > 0}>
          {status.jobs?.status === "ok" ? <T id="settings.system.running">Running</T> : <T id="settings.system.stalled">Stalled</T>}
          {status.jobs && <>
            <p><T id="settings.system.job-counts" values={{ failed: status.jobs.failed, waiting: status.jobs.waiting, time: date(status.jobs.lastCompletedAt) }}>{"{failed} failed · {waiting} waiting · last run {time}"}</T></p>
            {status.jobs.failed > 0 && <Button variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <T id="settings.system.hide">Hide Failed Jobs</T> : <T id="settings.system.show">Show Failed Jobs</T>}</Button>}
            {open && status.jobs.failures.map((job) => <div className="system-status-failure" key={job.id}>
              <div><strong>{job.type}</strong><p><T id="settings.system.attempts" values={{ time: date(job.at), attempts: job.attempts }}>{"{time} · {attempts} attempts"}</T></p><p>{job.error}</p></div>
              <Button variant="outline" disabled={retrying !== null} onClick={() => void retry(job.id)}><T id="settings.system.retry">Retry</T></Button>
            </div>)}
          </>}
        </Row>
        <Row name={<T id="settings.system.storage">File Storage</T>} attention={!status.storage}>
          {status.storage ? <Plural id="settings.system.storage-detail" count={status.storage.bytes} values={{ provider: status.storage.provider, bytes: status.storage.bytes.toLocaleString() }} one="{provider} · {bytes} byte used" other="{provider} · {bytes} bytes used" /> : <T id="settings.system.storage-unknown">Unable to check storage</T>}
        </Row>
        <Row name={<T id="settings.system.backup">Nightly Backup</T>} attention={!status.backup || status.backup.missed}>
          {status.backup?.missed ? <T id="settings.system.missed" values={{ time: date(status.backup.successful?.at) }}>{"Missed: last {time}"}</T> : <T id="settings.system.last-backup" values={{ time: date(status.backup?.successful?.at) }}>{"Last successful run {time}"}</T>}
          {status.backup?.successful && <p><Plural id="settings.system.backup-detail" count={status.backup.successful.filesCopied} values={{ bytes: status.backup.successful.dumpBytes.toLocaleString(), files: status.backup.successful.filesCopied }} one="{bytes} dump bytes · {files} file · encrypted · copy kept off-site" other="{bytes} dump bytes · {files} files · encrypted · copy kept off-site" /></p>}
          <p><a href="https://github.com/seethesy/flowbase-ops/actions" target="_blank" rel="noreferrer"><T id="settings.system.open-runs">Open Runs ↗</T></a></p>
        </Row>
        <Row name={<T id="settings.system.restore">Restore Check</T>} attention={status.backup?.restore?.result !== "passed"}>
          <span>{status.backup?.restore?.result === "passed" ? <T id="settings.system.passed">Passed</T> : status.backup?.restore?.result === "failed" ? <T id="settings.system.failed">Failed</T> : <T id="settings.system.not-checked">Not checked</T>}</span>
          {status.backup?.restore && <p><T id="settings.system.restore-counts" values={{ tables: status.backup.restore.tables ?? "—", expectedTables: status.backup.restore.expectedTables ?? "—", migrations: status.backup.restore.migrations ?? "—", expectedMigrations: status.backup.restore.expectedMigrations ?? "—" }}>{"{tables}/{expectedTables} tables · {migrations}/{expectedMigrations} migrations"}</T></p>}
        </Row>
        <Row name={<T id="settings.system.email">Email</T>} attention={!status.email.configured}>
          {status.email.configured ? <T id="settings.system.configured">Configured</T> : <T id="settings.system.not-configured">Not configured</T>}
          <p>{status.email.sender ?? "—"}</p><p><T id="settings.system.last-email" values={{ time: date(status.email.lastSentAt) }}>{"Last sent {time}"}</T></p>
        </Row>
      </>}
    </div>
  </Section>;
}
