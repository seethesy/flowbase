import { Dropdown } from "../../components/ui/Dropdown";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { useMemo, useState, type ReactNode } from "react";
import type { ColumnDef } from "../../components/shared/table-features";
import { Link, useParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import {
  applyTransformsWithNotes,
  autoMap,
  batches,
  headingIndex,
  mapRows,
  type ImportChoice,
  type ImportLog,
  type ImportModuleInfo,
  type ImportRowPlan,
  type ImportRowResult,
} from "../../../shared/imports";
import { useResource } from "../../app/useResource";
import {
  Button,
  LoadingSkeleton,
  PageHeader,
  Section,
  ErrorText,
  DataTable,
  FilterBar,
  UploadDropZone,
} from "../../components/shared";
import { usePageLayoutContext } from "../../app/live-edit/layout-state";
import { RowLinkHint, rowLinkProps, rowLinkTip } from "../../components/shared/row-link";
import { LayoutItem, LayoutRow } from "../../app/live-edit/layout-row";
import { readImportFile, type NamedSheet } from "../../services/import-files";
import { usePermissions } from "../../app/permissions";
import { importsApi } from "../../services/imports";
import { dateTimeLabel } from "../inventory/inventory-labels";
import { NoAccess } from "../../components/shared/no-access";
import { developerLink, mySettingsLink } from "../../../shared/settings-tabs";
import { counted } from "../../../shared/plural";
import { Plural, T, LabelT } from "../../app/copy";
import "../inventory/inventory.css";
import "./imports.css";

// What the dry run will do with each row (editable under imports.dry-run-report.action).
const planActionLabels: Record<string, string> = { skip: "Unchanged", update: "Updates", create: "Creates" };

// Data import: choose a CSV or XLSX file, map its columns, check the
// rows (dry run), then import them in batches of 100. The browser parses the file
// (ADR-09); the API checks and writes. Each module importer (inventory, recipes,
// leads) appears here once its ticket registers it.

// Developer › Imports (not under the Inventory heading), for a Software
// Engineer: a card per importer, with when it last ran and who ran it,
// then the recent imports. Import records are a history: they can be opened but
// not edited or deleted.
const importerDescriptions: Record<string, ReactNode> = {
  master_inventory: <T id="imports.import-list.master-inventory-description">Rentals, decor and supplies with categories, types, storage and quantities.</T>,
  bar_inventory: <T id="imports.import-list.bar-inventory-description">Liquor, wine, beer and mixers with tiers, containers and distributors.</T>,
  kitchen_inventory: <T id="imports.import-list.kitchen-inventory-description">Ingredients with categories, subcategories, kitchen storage, quantities, costs and distributors.</T>,
  events: <T id="imports.import-list.events-description">Events with their lead, client, date, guests and venue.</T>,
  recipes: <T id="imports.import-list.recipes-description">{"Dishes from the recipe book's Menu tab, with their ingredients, allergens and method."}</T>,
};
// Importers Developer › Imports offers that aren't built yet: their
// card says so until the Worker registers them.
const plannedImporters = [{ key: "leads", label: "Leads" }];
// Bulk file imports: many Word or PDF files at once, each matched to
// its event and reviewed before anything is saved.
const fileImporters = [
  { path: "/settings/imports/files/proposals", label: <T id="imports.import-list.proposal-files">Proposal Files</T>,
    description: <T id="imports.import-list.proposal-files-description">Many proposal .docx and PDF files, each added to its event.</T> },
  { path: "/settings/imports/files/beos", label: <T id="imports.import-list.beo-files">BEO Files</T>,
    description: <T id="imports.import-list.beo-files-description">{"Many BEO .docx and PDF files, each read into its event's BEO."}</T> },
];
const importPath = (key: string) => `/settings/imports/${encodeURIComponent(key)}`;
// One import's own page, under Developer.
export const importLogPath = (id: string) => `/settings/imports/log/${encodeURIComponent(id)}`;

const noAccess = <NoAccess backTo={mySettingsLink} title={<T id="imports.import-list.no-access">You don't have access to Imports.</T>} />;

// Developer › Imports: the importers on top, the import log below, in one card.
// Each importer opens its own page.
export function ImportsCard() {
  return usePermissions().can("imports.run") ? <Imports /> : noAccess;
}

function Imports() {
  const modules = useResource(["imports", "modules"], () => importsApi.modules());
  const logs = useResource(["imports", "logs", undefined, 0], () => importsApi.list(undefined), { keepPrevious: true });
  const lastRun = (key: string) => logs.data?.find((log) => log.module === key);
  return (
    <Section title={<T id="imports.import-list.settings-imports">Imports</T>} collapsible>
      <LayoutRow rowKey="imports.hint"><p className="settings-hint"><T id="inventory-screen.imports.bring-records-in-from">Bring records in from a spreadsheet. Re-running a file updates what it imported before.</T></p></LayoutRow>
      {modules.error ? (
        <ErrorText message={modules.error} />
      ) : !modules.data ? (
        <LoadingSkeleton />
      ) : !modules.data.length ? (
        <p className="muted"><T id="imports.import-list.no-importers-are-available-to">No importers are available to you yet.</T></p>
      ) : (
        <ul className="import-cards" aria-label="Importers">
          {modules.data.map((module) => {
            const last = lastRun(module.key);
            return (
              <li key={module.key}>
                <h3><Link to={importPath(module.key)}>{module.label}</Link></h3>
                {importerDescriptions[module.key] && <p>{importerDescriptions[module.key]}</p>}
                <small>
                  {last
                    ? <T id="imports.import-list.last-run" values={{ date: dateTimeLabel(last.createdAt), name: last.createdByName ?? "—" }}>{"Last run {date} by {name}"}</T>
                    : <T id="imports.import-list.never-run">Never run</T>}
                </small>
                <Button variant="outline" asChild>
                  <Link to={importPath(module.key)}>
                    <T id="imports.import-list.import-file">Import File</T>
                  </Link>
                </Button>
              </li>
            );
          })}
          {fileImporters.map((importer) => (
            <li key={importer.path}>
              <h3><Link to={importer.path}>{importer.label}</Link></h3>
              <p>{importer.description}</p>
              <Button variant="outline" asChild>
                <Link to={importer.path}><T id="imports.import-list.import-files">Import Files</T></Link>
              </Button>
            </li>
          ))}
          {plannedImporters
            .filter((planned) => !modules.data?.some((module) => module.key === planned.key))
            .map((planned) => (
              <li key={planned.key} aria-disabled="true">
                <h3>{planned.label}</h3>
                <small><T id="imports.import-list.not-available-yet">Importer not available yet</T></small>
              </li>
            ))}
        </ul>
      )}
      <ImportLogTable />
    </Section>
  );
}

export function ImportPage() {
  return usePermissions().can("imports.run") ? <ImportModulePage /> : noAccess;
}
function ImportModulePage() {
  const { module: key = "" } = useParams();
  const module = useResource(["imports", "module", key], () => importsApi.module(key));
  return (
    <>
      <PageHeader pageKey="imports.detail"
        eyebrow={<T id="imports.import-page.imports">Imports</T>}
        title={module.data ? <T id="imports.import-page.import" values={{ label: module.data.label }}>{"Import {label}"}</T> : <T id="imports.import-page.import-2">Import</T>}
        subtitle={<T id="imports.import-page.choose-a-csv-or-excel">Choose a CSV or Excel (.xlsx) file. Nothing is saved until you import.</T>}
      >
        <Button asChild variant="outline">
          <Link to={developerLink("imports")}><T id="imports.import-page.all-imports">All Imports</T></Link>
        </Button>
      </PageHeader>
      {module.error ? (
        <ErrorText message={module.error} />
      ) : !module.data ? (
        <LoadingSkeleton />
      ) : (
        <ImportFlow key={module.data.key} module={module.data} />
      )}
    </>
  );
}

// A chosen file and its sheets; a workbook with several waits for the user to
// pick one.
type Loaded = { name: string; sheets: NamedSheet[]; index: number | null };
type Committed = { log: ImportLog; failures: ImportRowResult[] };

function ImportFlow({ module }: { module: ImportModuleInfo }) {
  const [file, setFile] = useState<Loaded | null>(null);
  const [mapping, setMapping] = useState<Record<string, number | null>>({});
  const [plans, setPlans] = useState<ImportRowPlan[] | null>(null);
  const [committed, setCommitted] = useState<Committed | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [logVersion, setLogVersion] = useState(0);
  // The review's decisions by choice key, and which keys each row asks.
  const [decisions, setDecisions] = useState<Record<string, string>>({});

  const sheet = file && file.index !== null ? file.sheets[file.index] : null;
  const headings = useMemo(() => {
    if (!sheet) return [];
    const index = headingIndex(sheet.sheet);
    return index === -1 ? [] : sheet.sheet[index].map((cell) => cell.trim());
  }, [sheet]);
  const transformed = useMemo(
    () =>
      sheet
        ? applyTransformsWithNotes(mapRows(sheet.sheet, mapping), module.transforms)
        : { rows: [], notes: [] },
    [sheet, mapping, module.transforms],
  );
  // The log names the tab when the workbook had several ("Book.xlsx › Kitchen").
  const fileName =
    file && sheet && file.sheets.length > 1
      ? `${file.name} › ${sheet.name}`.slice(0, 255)
      : (file?.name ?? "");
  const rows = transformed.rows;
  const choiceKeys = useMemo(
    () => new Map((plans ?? []).map((plan) => [plan.rowNumber, (plan.choices ?? []).map((choice) => choice.key)])),
    [plans],
  );
  // Each row goes with the decisions it asked for, as `choice:<key>`.
  const withChoices = (part: typeof rows) =>
    part.map((row) => {
      const keys = (choiceKeys.get(row.rowNumber) ?? []).filter((key) => decisions[key]);
      return keys.length
        ? { ...row, values: { ...row.values, ...Object.fromEntries(keys.map((key) => [`choice:${key}`, decisions[key]])) } }
        : row;
    });
  const missing = module.fields.filter(
    (field) => field.required && (mapping[field.key] ?? null) === null,
  );

  const choose = async (chosen: File | undefined) => {
    setPlans(null);
    setCommitted(null);
    setError("");
    if (!chosen) return setFile(null);
    try {
      const sheets = (await readImportFile(chosen)).filter(
        (candidate) => headingIndex(candidate.sheet) !== -1,
      );
      if (!sheets.length) throw new Error("The file is empty.");
      const loaded: Loaded = { name: chosen.name, sheets, index: null };
      if (sheets.length === 1) pickSheet(loaded, 0);
      else {
        setFile(loaded);
        setMapping({});
      }
    } catch (failure) {
      setFile(null);
      setError((failure as Error).message);
    }
  };
  // Each sheet is read like its own CSV: its own heading row and column mapping.
  const pickSheet = (loaded: Loaded, index: number) => {
    setPlans(null);
    setCommitted(null);
    const picked = loaded.sheets[index].sheet;
    setFile({ ...loaded, index });
    setMapping(autoMap(picked[headingIndex(picked)], module.fields));
  };
  const remap = (field: string, column: string) => {
    setPlans(null);
    setCommitted(null);
    setMapping((current) => ({
      ...current,
      [field]: column === "" ? null : Number(column),
    }));
  };

  // The dry run, one request per 100 rows.
  const check = async () => {
    setError("");
    setCommitted(null);
    const all: ImportRowPlan[] = [];
    try {
      const parts = batches(rows);
      for (const [index, part] of parts.entries()) {
        setBusy(`Checking rows… ${index + 1} of ${parts.length}`);
        all.push(...(await importsApi.dryRun(module.key, withChoices(part))));
      }
      setPlans(all);
      // What each choice is now: the decision made, else the importer's default.
      const next: Record<string, string> = {};
      for (const choice of all.flatMap((plan) => plan.choices ?? []))
        if (!(choice.key in next) && (decisions[choice.key] ?? choice.value)) next[choice.key] = decisions[choice.key] ?? choice.value!;
      setDecisions(next);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy("");
    }
  };

  // Commits in batches; a failed row is reported and the rest carry on.
  const commit = async () => {
    if (!sheet) return;
    setError("");
    const failures: ImportRowResult[] = [];
    try {
      let log = await importsApi.start({
        module: module.key,
        fileName,
        rowCount: rows.length,
      });
      const parts = batches(rows);
      for (const [index, part] of parts.entries()) {
        setBusy(`Importing… ${index + 1} of ${parts.length}`);
        const result = await importsApi.batch(log.id, withChoices(part));
        failures.push(
          ...result.results.filter((row) => row.outcome === "failed"),
        );
        log = result.log;
      }
      log = await importsApi.complete(log.id);
      setCommitted({ log, failures });
      setPlans(null);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy("");
      setLogVersion((current) => current + 1);
    }
  };

  return (
    <>
      <PageGrid pageKey="imports.detail">
      <Block id="file" name="Import File" h={8}>
      <Section title={<T id="imports.import-flow.file">File</T>}>
        <UploadDropZone label="File"
          accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          hint={<T id="imports.import-flow.file-hint">CSV or Excel (.xlsx)</T>}
          onFiles={(files) => void choose(files[0])} />
        {file && file.sheets.length > 1 && (
          <label className="form-field">
            <span><T id="imports.import-flow.sheet">Sheet</T></span>
            <Dropdown
              aria-label="Sheet"
              value={file.index ?? ""}
              onChange={(event) => {
                if (event.target.value !== "") pickSheet(file, Number(event.target.value));
              }}
            >
              <option value="">— Choose a sheet —</option>
              {file.sheets.map((candidate, index) => (
                <option key={index} value={index}>{candidate.name}</option>
              ))}
            </Dropdown>
          </label>
        )}
        {file && file.index === null && (
          <p className="muted">
            <Plural id="imports.import-flow.choose-sheet" count={file.sheets.length} values={{ name: file.name }} one="{name} has {count} sheet. Choose the one to import; each sheet imports like its own CSV." other="{name} has {count} sheets. Choose the one to import; each sheet imports like its own CSV." />
          </p>
        )}
        {file && sheet && (
          <p className="muted">
            <T id="imports.import-flow.to-import" values={{ name: fileName, plural: counted(rows.length, "row") }}>{"{name}: {plural} to import."}</T>
          </p>
        )}
        <ErrorText message={error} />
      </Section>

      </Block>
      <Block id="columns" name="Column Mapping" h={14}>
      {sheet && (
        <Section title={<T id="imports.import-flow.columns">Columns</T>}>
          <div className="import-mapping">
            {module.fields.map((field) => (
              <label className="form-field" key={field.key}>
                <span>
                  {field.label}
                  {field.required && <T id="imports.import-flow.required">{" (required)"}</T>}
                </span>
                <Dropdown
                  aria-label={field.label}
                  value={mapping[field.key] ?? ""}
                  onChange={(event) => remap(field.key, event.target.value)}
                >
                  <option value="">— Not in file —</option>
                  {headings.map((heading, index) => (
                    <option key={index} value={index}>
                      {heading || `Column ${index + 1}`}
                    </option>
                  ))}
                </Dropdown>
              </label>
            ))}
          </div>
          {missing.length > 0 && (
            <p className="error-message">
              <T id="imports.import-flow.choose-a-column-for">{"Choose a column for "}</T>{missing.map((field) => field.label).join(", ")}.
            </p>
          )}
          <div className="import-actions">
            <Button
              type="button"
              disabled={!rows.length || missing.length > 0 || Boolean(busy)}
              onClick={() => void check()}
            >
              <T id="imports.import-flow.check-rows">Check Rows</T>
            </Button>
          </div>
        </Section>
      )}

      </Block>
      <Block id="results" name="Import Results" h={16}>
      {busy && (
        <p role="status" className="import-progress">
          {busy}
        </p>
      )}

      {plans && (
        <DryRunReport
          plans={plans}
          dropped={transformed.notes}
          busy={Boolean(busy)}
          onImport={() => void commit()}
          decisions={decisions}
          onDecide={(key, value) => setDecisions((current) => ({ ...current, [key]: value }))}
        />
      )}

      {committed && <CommitSummary committed={committed} />}

      </Block>
      <Block id="history" name="Import History" h={12}><ImportLogTable module={module.key} version={logVersion} /></Block>
      </PageGrid>
    </>
  );
}

function DryRunReport({
  plans,
  dropped,
  busy,
  onImport,
  decisions,
  onDecide,
}: {
  plans: ImportRowPlan[];
  // Rows the importer's row rules skipped, merged or renamed before the check.
  dropped: { rowNumber: number; text: string }[];
  busy: boolean;
  onImport: () => void;
  decisions: Record<string, string>;
  onDecide: (key: string, value: string) => void;
}) {
  // One decision per key, however many rows ask it.
  const choices = new Map<string, { choice: ImportChoice; rows: number[] }>();
  for (const plan of plans)
    for (const choice of plan.choices ?? []) {
      const entry = choices.get(choice.key) ?? { choice, rows: [] };
      entry.rows.push(plan.rowNumber);
      choices.set(choice.key, entry);
    }
  const undecided = [...choices.keys()].filter((key) => !decisions[key]).length;
  const count = (action: ImportRowPlan["action"]) =>
    plans.filter((plan) => plan.action === action).length;
  const errors = plans.filter((plan) => plan.action === "error");
  const duplicates = plans.filter((plan) => plan.duplicates.length > 0);
  // Rows sharing a key: the later one updates what the earlier one created.
  const firstRow = new Map<string, number>();
  const repeated: { rowNumber: number; firstRow: number }[] = [];
  for (const plan of plans) {
    if (!plan.externalKey) continue;
    const first = firstRow.get(plan.externalKey);
    if (first === undefined) firstRow.set(plan.externalKey, plan.rowNumber);
    else repeated.push({ rowNumber: plan.rowNumber, firstRow: first });
  }
  const importable = plans.length - errors.length;
  const described = plans.filter((plan) => plan.summary && plan.action !== "error");
  const reviewed = plans.filter((plan) => plan.notes?.length);
  return (
    <Section title={<T id="imports.dry-run-report.dry-run">Dry Run</T>}>
      <ul className="import-summary" aria-label="Dry Run Summary">
        <li><T id="imports.dry-run-report.to-create" values={{ count: count("create") }}>{"{count} to create"}</T></li>
        <li><T id="imports.dry-run-report.to-update" values={{ count: count("update") }}>{"{count} to update"}</T></li>
        <li><T id="imports.dry-run-report.unchanged" values={{ count: count("skip") }}>{"{count} unchanged"}</T></li>
        <li><T id="imports.dry-run-report.with-errors" values={{ plural: counted(errors.length, "row") }}>{"{plural} with errors"}</T></li>
      </ul>
      {errors.length > 0 && (
        <>
          <h3><T id="imports.dry-run-report.rows-with-errors">Rows With Errors</T></h3>
          <p className="muted"><T id="imports.dry-run-report.these-rows-are-skipped-the">These rows are skipped; the others still import.</T></p>
          <RowTable
            label="Rows With Errors"
            rows={errors.map((plan) => [plan.rowNumber, plan.errors.join(" ")])}
          />
        </>
      )}
      {dropped.length > 0 && (
        <>
          <h3><T id="imports.dry-run-report.skipped-merged-or-renamed-rows">Skipped, Merged or Renamed Rows</T></h3>
          <p className="muted">
            <T id="imports.dry-run-report.the-importer-s-row-rules" values={{ plural: counted(dropped.length, "row") }}>{"{plural} the importer's row rules left out or renamed; every other row of the file is checked below."}</T>
          </p>
          <RowTable
            label="Skipped, Merged or Renamed Rows"
            column="Note"
            rows={dropped.map((note) => [note.rowNumber, note.text])}
          />
        </>
      )}
      {reviewed.length > 0 && (
        <>
          <h3><T id="imports.dry-run-report.to-review">To Review</T></h3>
          <RowTable
            label="To Review"
            column="Note"
            rows={reviewed.map((plan) => [plan.rowNumber, (plan.notes ?? []).join(" ")])}
          />
        </>
      )}
      {described.length > 0 && (
        <>
          <h3><T id="imports.dry-run-report.items">Items</T></h3>
          <RowTable
            label="Items"
            column="What the importer will do"
            rows={described.map((plan) => [
              plan.rowNumber,
              <><LabelT id="imports.dry-run-report.action" value={plan.action}>{planActionLabels[plan.action]}</LabelT>: {plan.summary}</>,
            ])}
          />
        </>
      )}
      {duplicates.length > 0 && (
        <>
          <h3><T id="imports.dry-run-report.possible-duplicates">Possible Duplicates</T></h3>
          <RowTable
            label="Possible Duplicates"
            rows={duplicates.map((plan) => [
              plan.rowNumber,
              <T id="imports.dry-run-report.looks-like" values={{ matches: plan.duplicates.map((match) => match.label).join(", ") }}>{"Looks like {matches}"}</T>,
            ])}
          />
        </>
      )}
      {repeated.length > 0 && (
        <>
          <h3><T id="imports.dry-run-report.repeated-in-this-file">Repeated in This File</T></h3>
          <RowTable
            label="Repeated in This File"
            rows={repeated.map((row) => [
              row.rowNumber,
              <T id="imports.dry-run-report.same-key-as-row" values={{ row: row.firstRow }}>{"Same key as row {row}; it updates that record."}</T>,
            ])}
          />
        </>
      )}
      {choices.size > 0 && (
        <>
          <h3><T id="imports.dry-run-report.decisions">Decisions</T></h3>
          <p className="muted">
            <T id="imports.dry-run-report.decisions-hint" values={{ count: undecided }}>{"Each applies to every row listed. {count} still to choose; nothing imports until every one is chosen."}</T>
          </p>
          <div className="table-scroll">
            <table className="stock-table" aria-label="Decisions">
              <thead>
                <tr>
                  <th><T id="imports.dry-run-report.decision">Decision</T></th>
                  <th><T id="imports.dry-run-report.decision-rows">Rows</T></th>
                  <th><T id="imports.dry-run-report.decision-choice">Choice</T></th>
                </tr>
              </thead>
              <tbody>
                {[...choices.values()].map(({ choice, rows }) => (
                  <tr key={choice.key}>
                    <td>{choice.label}</td>
                    <td>{rows.join(", ")}</td>
                    <td>
                      <Dropdown
                        aria-label={choice.label}
                        value={decisions[choice.key] ?? ""}
                        options={[
                          { value: "", label: "Choose…", text: "Choose…" },
                          ...choice.options.map((option) => ({ value: option.value, label: option.label, text: option.label })),
                        ]}
                        onValueChange={(value) => value && onDecide(choice.key, value)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <div className="import-actions">
        <Button
          type="button"
          disabled={!importable || busy || undecided > 0}
          onClick={onImport}
        >
          <T id="imports.dry-run-report.import" values={{ importable: counted(importable, "row") }}>{"Import {importable}"}</T>
        </Button>
      </div>
    </Section>
  );
}

function CommitSummary({ committed }: { committed: Committed }) {
  const { log, failures } = committed;
  return (
    <Section title={<T id="imports.commit-summary.imported">Imported</T>}>
      <p role="status">
        <T id="imports.commit-summary.imported-created-updated-unchanged-failed" values={{ fileName: log.fileName, created: log.created, updated: log.updated, skipped: log.skipped, failed: log.failed }}>{"Imported {fileName}: {created} created, {updated} updated, {skipped} unchanged, {failed} failed."}</T>
      </p>
      {failures.length > 0 && (
        <RowTable
          label="Rows That Failed"
          rows={failures.map((row) => [row.rowNumber, row.error ?? ""])}
        />
      )}
    </Section>
  );
}

function RowTable({
  label,
  rows,
  column = "Problem",
}: {
  label: string;
  rows: [number, ReactNode][];
  column?: string;
}) {
  return (
    <div className="table-scroll">
      <table className="stock-table" aria-label={label}>
        <thead>
          <tr>
            <th><T id="imports.row-table.row">Row</T></th>
            <th><LabelT id="imports.row-table.column" value={column}>{column}</LabelT></th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([rowNumber, text], index) => (
            <tr key={`${rowNumber}-${index}`}>
              <td>{rowNumber}</td>
              <td>{text}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// The import log: who imported which file, when, and the row counts.
// The preview's columns (Open, Date, Importer, File, New, Updated,
// Errors, By). Records are a history: a row opens the import's page,
// read-only; none is deleted.
const importerLabel = (key: string, modules: ImportModuleInfo[] | undefined) =>
  modules?.find((module) => module.key === key)?.label
    ?? plannedImporters.find((planned) => planned.key === key)?.label ?? key;
function ImportLogTable({
  module,
  version = 0,
}: {
  module?: string;
  version?: number;
}) {
  // Re-keyed after each import; the previous logs stay until the new ones load.
  const logs = useResource(
    ["imports", "logs", module, version],
    () => importsApi.list(module),
    { keepPrevious: true },
  );
  const modules = useResource(["imports", "modules"], () => importsApi.modules());
  const layout = usePageLayoutContext();
  const tableMode = layout?.pageKey === "settings.imports" && Boolean(layout.editing || layout.doc?.tables["settings.import-log"]);
  const navigate = useNavigate();
  const columns: ColumnDef<ImportLog, unknown>[] = [
    { accessorKey: "createdAt", header: "Date", cell: ({ row }) => dateTimeLabel(row.original.createdAt) },
    { accessorKey: "module", header: "Importer", cell: ({ row }) => importerLabel(row.original.module, modules.data) },
    { accessorKey: "fileName", header: "File" },
    { accessorKey: "created", header: "New" },
    { accessorKey: "updated", header: "Updated" },
    { accessorKey: "failed", header: "Errors" },
    { id: "createdByName", accessorFn: (row) => row.createdByName ?? "—", header: "By" },
  ];
  return (
    <Section title={<T id="imports.import-log-table.recent-imports">Recent Imports</T>}
      action={!tableMode && Boolean(logs.data?.length) ? <LayoutItem id="imports.import-log-table.hint" name="Hint"><RowLinkHint /></LayoutItem> : undefined}>
      {logs.error ? (
        <ErrorText message={logs.error} />
      ) : !logs.data ? (
        <LoadingSkeleton />
      ) : !logs.data.length && !tableMode ? (
        <p className="muted"><T id="imports.import-log-table.no-imports-yet">No imports yet.</T></p>
      ) : tableMode ? <><FilterBar table="settings.import-log">{null}</FilterBar>
        <DataTable copyKey="settings.import-log" data={logs.data} columns={columns} rowHref={(log) => importLogPath(log.id)} label={<T id="imports.import-log-table.recent-imports">Recent Imports</T>} labelOne={<T id="imports.import-log-table.recent-imports-one">Recent Import</T>} tip={rowLinkTip} /></> : (
        <div className="table-scroll">
          <table className="stock-table" aria-label="Recent Imports">
            <thead>
              <tr>
                <th><T id="imports.import-log-table.date">Date</T></th>
                <th><T id="imports.import-log-table.importer">Importer</T></th>
                <th><T id="imports.import-log-table.file">File</T></th>
                <th><T id="imports.import-log-table.new">New</T></th>
                <th><T id="imports.import-log-table.updated">Updated</T></th>
                <th><T id="imports.import-log-table.errors">Errors</T></th>
                <th><T id="imports.import-log-table.by">By</T></th>
              </tr>
            </thead>
            <tbody>
              {logs.data.map((log) => (
                // The row (or its date, a link) opens the import's page.
                <tr key={log.id} className="table-row-openable" {...rowLinkProps(importLogPath(log.id), () => navigate(importLogPath(log.id)))}>
                  <td>
                    <Link className="table-link" to={importLogPath(log.id)}>{dateTimeLabel(log.createdAt)}</Link>
                  </td>
                  <td>{importerLabel(log.module, modules.data)}</td>
                  <td>{log.fileName}</td>
                  <td>{log.created}</td>
                  <td>{log.updated}</td>
                  <td>{log.failed}</td>
                  <td>{log.createdByName ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

// One import's page (a side panel before), Admin only:
// the record of the run, read-only.
export function ImportLogPage() {
  return usePermissions().can("imports.run") ? <ImportLogRecord /> : noAccess;
}
function ImportLogRecord() {
  const { id = "" } = useParams();
  const log = useResource(["imports", "log", id], () => importsApi.get(id));
  const modules = useResource(["imports", "modules"], () => importsApi.modules());
  return (
    <>
      <PageHeader pageKey="imports.log"
        eyebrow={<T id="imports.import-log-page.imports">Imports</T>}
        title={log.data?.fileName ?? <T id="imports.import-log-page.import">Import</T>}
        subtitle={<T id="imports.import-log-detail.read-only">Import records are kept as history and can't be edited or deleted.</T>}
      >
        <Button asChild variant="outline">
          <Link to={developerLink("imports")}><T id="imports.import-page.all-imports">All Imports</T></Link>
        </Button>
      </PageHeader>
      <PageGrid pageKey="imports.log">
        <Block id="record" name="Import Record" h={10}>
          {log.error ? <ErrorText message={log.error} /> : !log.data ? <LoadingSkeleton /> : (
            <ImportLogDetail log={log.data} importer={importerLabel(log.data.module, modules.data)} />
          )}
        </Block>
      </PageGrid>
    </>
  );
}

function ImportLogDetail({ log, importer }: { log: ImportLog; importer: string }) {  const rows: [ReactNode, ReactNode][] = [
    [<T id="imports.import-log-detail.importer">Importer</T>, importer],
    [<T id="imports.import-log-detail.date">Date</T>, dateTimeLabel(log.createdAt)],
    [<T id="imports.import-log-detail.by">By</T>, log.createdByName ?? "—"],
    [<T id="imports.import-log-detail.rows">Rows</T>, log.rowCount],
    [<T id="imports.import-log-detail.new">New</T>, log.created],
    [<T id="imports.import-log-detail.updated">Updated</T>, log.updated],
    [<T id="imports.import-log-detail.unchanged">Unchanged</T>, log.skipped],
    [<T id="imports.import-log-detail.errors">Errors</T>, log.failed],
    [<T id="imports.import-log-detail.status">Status</T>, log.status === "completed"
      ? <T id="imports.import-log-table.done">Done</T> : <T id="imports.import-log-table.not-finished">Not finished</T>],
  ];
  return (
    <Section title={<T id="imports.import-log-page.record">Import Record</T>}>
      <dl className="import-log-detail" aria-label="Import Record">
        {rows.map(([label, value], index) => (
          <div key={index}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
    </Section>
  );
}
