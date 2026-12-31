import { availableFoodPackages } from "../../../shared/food-packages";
import { planningApi } from "../../services/planning";
import { TimeInput } from "../../components/shared/time-input";
import { Dropdown } from "../../components/ui/Dropdown";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Plus, Printer, RefreshCw, Trash2, Undo2, X } from "lucide-react";
import type { FlowEvent } from "../../../shared/core-records";
import type { RegeneratePreview } from "../../../shared/planning";
import { kitchenDisplayLabels, kitchenDisplays, type KitchenDisplay, type KitchenLine, type KitchenMenu } from "../../../shared/kitchen-menu";
import { useResource } from "../../app/useResource";
import { usePermissions } from "../../app/permissions";
import { Button, FormField, LoadingSkeleton, ErrorText, RecordBubble } from "../../components/shared";
import { preparationApi } from "../../services/preparation";
import { recipesApi } from "../../services/core";
import { mapRecords, optimistic } from "../../app/optimistic";
import { staffApi } from "../../services/staff";
import { tasksApi } from "../../services/tasks";
import { utcToBusinessTime } from "../../../shared/time";
import { date, time } from "./event-format";
import "./event-preparation.css";
import { RoundCheck } from "../../components/ui/round-check";
import { Plural, T, useCopy } from "../../app/copy";
import { recipePickOption } from "../kitchen/recipe-kind";
import { CardActions } from "./event-tabs";

// The Menu card's Food tab, and what it shares with the pull lists.

export const useAction = () => {
  const [error, setError] = useState("");
  const run = async (action: () => Promise<unknown>) => {
    setError("");
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return { error, run };
};

const kinds = { added: "Add", changed: "Change", removed: "Remove", kept: "Keep" } as const;

// What rebuilding a list would change, with the choice to throw manual edits
// away: the menu's Regenerate and the pull lists' Generate.
export function RegenerationChanges({ result, discard, onDiscard }: {
  result: RegeneratePreview | null;
  discard: boolean;
  onDiscard: (discard: boolean) => void;
}) {
  return (
    <>
      <label>
        <RoundCheck
          checked={discard}
          onChange={(e) => onDiscard(e.target.checked)}
        /><T id="event-preparation.regenerate-button.discard-manual-edits-and-removals">{" Discard Manual Edits and Removals"}</T>
      </label>
      {!result ? (
        <p className="muted"><T id="event-preparation.regenerate-button.checking">Checking…</T></p>
      ) : result.upToDate ? (
        <p><T id="event-preparation.regenerate-button.already-up-to-date-nothing">Already up to date. Nothing would change.</T></p>
      ) : (
        <ul>
          {result.changes.map((change, index) => (
            <li key={index} data-kind={change.kind}>
              <strong>{kinds[change.kind]}</strong> {change.label}
              <small>
                {change.current && <T id="event-preparation.regenerate-button.now" values={{ current: change.current }}>{" now {current}"}</T>}
                {change.generated && ` → ${change.generated}`}
                {change.kind === "kept" &&
                  (change.reason === "removed"
                    ? <T id="event-preparation.regenerate-button.removed-by-hand-kept">{" (removed by hand, kept)"}</T>
                    : <T id="event-preparation.regenerate-button.edited-by-hand-kept">{" (edited by hand, kept)"}</T>)}
              </small>
            </li>
          ))}
        </ul>
      )}
      {result && result.skipped.length > 0 && (
        <p className="muted" data-kind="skipped">
          <T id="event-preparation.regenerate-button.skipped" values={{ items: result.skipped.join(", ") }}>{"Skipped (archived): {items}"}</T>
        </p>
      )}
    </>
  );
}

// The regenerate flow: preview what would change, optionally discard
// manual edits, then confirm.
function RegenerateButton({
  label,
  preview,
  apply,
}: {
  label: ReactNode;
  preview: (discardEdits: boolean) => Promise<RegeneratePreview>;
  apply: (discardEdits: boolean) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [result, setResult] = useState<RegeneratePreview | null>(null);
  const [error, setError] = useState("");
  const load = async (discardEdits: boolean) => {
    setError("");
    try {
      setResult(await preview(discardEdits));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setDiscard(false);
          setResult(null);
          setOpen(true);
          void load(false);
        }}
      >
        <RefreshCw size={14} />
        {label}
      </Button>
      {open && (
        <div className="regen-preview" role="region" aria-label="Regeneration Preview">
          <strong>{label}</strong>
          <ErrorText message={error} />
          <RegenerationChanges result={result} discard={discard} onDiscard={(next) => { setDiscard(next); void load(next); }} />
          <span className="page-actions">
            <Button
              disabled={!result || result.upToDate}
              onClick={async () => {
                try {
                  await apply(discard);
                  setOpen(false);
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              <T id="event-preparation.regenerate-button.regenerate">Regenerate</T>
            </Button>
            <Button variant="outline" onClick={() => setOpen(false)}>
              <T id="event-preparation.regenerate-button.cancel">Cancel</T>
            </Button>
          </span>
        </div>
      )}
    </>
  );
}

// A line or dish added by hand (Regenerate keeps it); who added it
// shows on hover.
export function AddedTag({ by }: { by: string | null }) {
  const title = useCopy("event-preparation.added-tag.title", "Added By {name}", { name: by ?? "" });
  return (
    <span className="prep-added" title={by ? title : undefined}>
      <T id="event-preparation.added-tag.added">Added</T>
    </span>
  );
}

// Quiet (grey, no red) where the removal can be undone.
export function RemoveButton({ name, onRemove, quiet = false }: { name: string; onRemove: () => void; quiet?: boolean }) {
  return (
    <Button variant={quiet ? "ghost" : "destructive-ghost"} size="icon" className={quiet ? "prep-remove prep-remove--quiet" : "prep-remove"} aria-label={`Remove ${name}`} onClick={onRemove}>
      {quiet ? <X size={14} aria-hidden /> : <Trash2 size={14} aria-hidden />}
    </Button>
  );
}

// A removed menu line leaves at once and comes back if the save fails.
const removeKitchenLine = (eventId: string, lineId: string) => optimistic({
  queries: { queryKey: ["event-kitchen-menu", eventId], exact: true },
  apply: (cached) => mapRecords(cached, new Set([lineId]), () => null),
  save: () => preparationApi.removeKitchenLine(eventId, lineId),
  commit: (_cached, answer) => answer,
  queue: `kitchen-line:${lineId}`,
});

// --- Kitchen menu ---------------------------------------------------------------

// The Menu card's Food tab for most people; the Kitchen (Kitchen Lead
// and Kitchen Staff) keeps its full view with Service style, Food leaves the
// kitchen, the courses and prep.
export function EventFoodTab({ event }: { event: FlowEvent }) {
  const { actor } = usePermissions();
  const kitchen = actor?.role === "kitchen_lead" || actor?.role === "kitchen_staff";
  return kitchen ? <KitchenMenuView event={event} /> : <FoodTable event={event} />;
}

const usePrinting = (bodyClass: string) => {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!printing) return;
    document.body.classList.add(bodyClass);
    const clear = () => { document.body.classList.remove(bodyClass); setPrinting(false); };
    window.addEventListener("afterprint", clear, { once: true });
    const frame = requestAnimationFrame(() => window.print());
    return () => { cancelAnimationFrame(frame); window.removeEventListener("afterprint", clear); document.body.classList.remove(bodyClass); };
  }, [printing, bodyClass]);
  return () => setPrinting(true);
};

// How a dish is served (Display), shown on the kitchen menu page.
function DisplayPick({ line, onChange }: { line: KitchenLine; onChange: (display: KitchenDisplay) => void }) {
  return (
    <Dropdown aria-label={`Display of ${line.name}`} value={line.display}
      onChange={(event) => event.target.value !== line.display && onChange(event.target.value as KitchenDisplay)}>
      <option value="">—</option>
      {kitchenDisplays.map((display) => <option key={display} value={display}>{kitchenDisplayLabels[display]}</option>)}
    </Dropdown>
  );
}
const displayText = (line: KitchenLine) => (line.display ? kitchenDisplayLabels[line.display] : "—");

// The printed kitchen sheet (both views print it).
function KitchenPrintSheet({ event, data }: { event: FlowEvent; data: KitchenMenu }) {
  return (
    <article className="kitchen-print-sheet" aria-label="Kitchen Sheet">
      <h2><T id="event-preparation.event-kitchen-menu-section.kitchen-sheet" values={{ title: event.title }}>{"{title} — kitchen sheet"}</T></h2>
      <p>{date(event.date)}{data.serviceStyle && <T id="event-preparation.kitchen-print-sheet.service-style" values={{ style: data.serviceStyle }}>{" · Service style: {style}"}</T>} · {data.servings === null ? <T id="event-preparation.event-kitchen-menu-section.servings-tbd">Servings TBD</T> : <Plural id="event-preparation.event-kitchen-menu-section.servings" count={data.servings} values={{ servings: data.servings }} one="{servings} serving" other="{servings} servings" />}</p>
      <p><T id="event-preparation.event-kitchen-menu-section.food-leaves-kitchen">{"Food leaves kitchen: "}</T>{data.leavesKitchenTime ? time(data.leavesKitchenTime) : <T id="event-preparation.event-kitchen-menu-section.tbd">TBD</T>}</p>
      <p><T id="event-preparation.event-kitchen-menu-section.venue-arrival">{"Venue arrival: "}</T>{data.venueArrivalAt ? time(utcToBusinessTime(new Date(data.venueArrivalAt)).time) : <T id="event-preparation.event-kitchen-menu-section.tbd">TBD</T>}</p>
      {data.courses.map((course) => <section key={course.course}>
        <h3>{course.course}</h3>
        <ul>{course.lines.map((line) => <li key={line.id}>
          <strong>{line.name}</strong> — {line.plannedQuantity ?? <T id="event-preparation.event-kitchen-menu-section.tbd">TBD</T>}
          {line.notes && ` · ${line.notes}`}
          {line.allergens.length > 0 && <T id="event-preparation.event-kitchen-menu-section.allergens" values={{ join: line.allergens.join(", ") }}>{" · Allergens: {join}"}</T>}
        </li>)}</ul>
      </section>)}
      <h3><T id="event-preparation.event-kitchen-menu-section.prep-assignments">Prep Assignments</T></h3>
      <ul>{data.tasks.map((task) => <li key={task.id}>{task.title} — {task.assignees.map((person) => person.name).join(", ") || <T id="event-preparation.event-kitchen-menu-section.unassigned">Unassigned</T>}</li>)}</ul>
    </article>
  );
}

// What the Food tab shows, and the choices of whoever may change it.
export function useEventFood(eventId: string) {
  const menu = useResource(["event-kitchen-menu", eventId], () => preparationApi.kitchenMenu(eventId));
  const canEdit = menu.data?.canEdit ?? false;
  const { can } = usePermissions();
  const pick = canEdit && (can("events.write") || can("settings.manage"));
  const packages = useResource(["food-packages"], planningApi.foodPackages, { enabled: pick });
  const dishes = useResource(["recipes", "active"], () => recipesApi.list(), { enabled: canEdit });
  return { menu, canEdit, pick, packages, dishes };
}

// One table (Dish, Dietary, Servings, ×), an add row
// that searches the recipe book, and "From proposal vN", Regenerate and Print in
// the head. Regenerate keeps dishes added by hand. No "Added" pill;
// × is quiet and the removal shows Undo for ten seconds.
function FoodTable({ event }: { event: FlowEvent }) {
  const tbdPlaceholder = useCopy("event-preparation.event-kitchen-menu-section.tbd.placeholder", "TBD");
  const { menu, pick, packages, dishes } = useEventFood(event.id);
  const { error, run } = useAction();
  const [removed, setRemoved] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    if (!removed) return;
    const timer = setTimeout(() => setRemoved(null), 10_000);
    return () => clearTimeout(timer);
  }, [removed]);
  const print = usePrinting("printing-kitchen-sheet");
  if (menu.error) return <ErrorText message={menu.error} />;
  if (!menu.data) return <LoadingSkeleton />;
  const data: KitchenMenu = menu.data;
  const change = (action: () => Promise<KitchenMenu>) => run(async () => menu.replace(await action()));
  const lines = data.courses.flatMap((course) => course.lines).sort((a, b) => (a.menuOrder ?? 0) - (b.menuOrder ?? 0));
  const onMenu = new Set(lines.map((line) => line.recipeId));
  return (
    <>
      <CardActions>
        <span className="page-actions menu-card-head">
          {data.proposalVersion !== null && (
            <small className="muted">
              <T id="event-preparation.event-menu-card.from-proposal" values={{ version: data.proposalVersion }}>{"From proposal v{version}"}</T>
            </small>
          )}
          {data.canEdit && (
            <RegenerateButton
              label={<T id="event-preparation.event-menu-card.regenerate">Regenerate</T>}
              preview={(discard) => preparationApi.previewKitchen(event.id, discard)}
              apply={(discard) => change(() => preparationApi.regenerateKitchen(event.id, discard))}
            />
          )}
          <Button variant="outline" onClick={print}>
            <Printer size={14} />
            <T id="event-preparation.event-kitchen-menu-section.print">Print</T>
          </Button>
        </span>
      </CardActions>
      <ErrorText message={error || packages.error} />
      <KitchenPrintSheet event={event} data={data} />
      {!data.exists && <p className="muted"><T id="event-preparation.event-kitchen-menu-section.no-kitchen-menu-yet-start">No menu yet. Add a dish.</T></p>}
      {lines.length > 0 && (
        <table className="menu-card-table">
          <thead>
            <tr>
              <th scope="col"><T id="event-preparation.event-menu-card.dish">Dish</T></th>
              <th scope="col" className="menu-card-dietary"><T id="event-preparation.event-menu-card.dietary">Dietary</T></th>
              <th scope="col" className="menu-card-servings"><T id="event-preparation.event-menu-card.servings">Servings</T></th>
              {data.canEdit && <th scope="col" className="menu-card-end"><span className="sr-only"><T id="event-preparation.event-menu-card.remove">Remove</T></span></th>}
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.id} data-tbd={line.tbd || undefined}>
                <td>
                  <RecordBubble kind="recipe" id={line.recipeId}>{line.name}</RecordBubble>
                  {line.dietaryTags.length > 0 && <small className="menu-card-under">{line.dietaryTags.join(", ")}</small>}
                </td>
                <td className="menu-card-dietary">{line.dietaryTags.join(", ")}</td>
                <td className="menu-card-servings">
                  {data.canEdit ? (
                    <input
                      className="pull-quantity"
                      aria-label={`Servings of ${line.name}`}
                      inputMode="decimal"
                      placeholder={tbdPlaceholder} data-copy-id="event-preparation.event-kitchen-menu-section.tbd.placeholder"
                      defaultValue={line.plannedQuantity ?? ""}
                      onBlur={(e) => {
                        const text = e.target.value.trim();
                        const next = text === "" ? null : Number(text);
                        if (next !== null && !Number.isFinite(next)) return;
                        if (next !== line.plannedQuantity)
                          void change(() => preparationApi.updateKitchenLine(event.id, line.id, { plannedQuantity: next }));
                      }}
                    />
                  ) : (
                    line.plannedQuantity ?? <T id="event-preparation.event-kitchen-menu-section.tbd">TBD</T>
                  )}
                </td>
                {data.canEdit && (
                  <td className="menu-card-end">
                    <RemoveButton quiet name={line.name} onRemove={() => void run(async () => {
                      setRemoved(null);
                      await removeKitchenLine(event.id, line.id);
                      setRemoved({ id: line.id, name: line.name });
                    })} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data.canEdit && (
        <div className="menu-card-add">
          <Plus size={14} aria-hidden />
          <Dropdown
            searchable
            aria-label="Add a Dish From the Recipe Book"
            value=""
            placeholder={<T id="event-preparation.event-menu-card.add-dish">Add a Dish From the Recipe Book</T>}
            options={(dishes.data ?? []).filter((dish) => !onMenu.has(dish.id)).map(recipePickOption)}
            onValueChange={(recipeId) => recipeId && void change(() =>
              preparationApi.addKitchenLine(event.id, { recipeId, plannedQuantity: data.servings }))}
          />
          {pick && <Dropdown searchable aria-label="Add a Package" value=""
            placeholder={<T id="event-preparation.menu.add-package">Add a Package</T>}
            options={availableFoodPackages(packages.data ?? []).filter((pack) => pack.menuItems.some((item) => !onMenu.has(item.recipeId)))
              .map((pack) => ({ value: pack.id, label: pack.name }))}
            onValueChange={(packageId) => packageId && void change(() => preparationApi.addKitchenLine(event.id, { packageId }))} />}
        </div>
      )}
      {removed && (
        <div role="status" className="toast undo-toast">
          <span><T id="event-preparation.event-menu-card.removed" values={{ name: removed.name }}>{"Removed {name}."}</T></span>
          <button type="button" className="undo-toast__undo" onClick={() => {
            const line = removed;
            setRemoved(null);
            void change(() => preparationApi.restoreKitchenLine(event.id, line.id));
          }}>
            <Undo2 size={14} aria-hidden />
            <T id="event-preparation.event-menu-card.undo">Undo</T>
          </button>
          <button type="button" aria-label="Dismiss" className="undo-toast__close" onClick={() => setRemoved(null)}>
            <X size={14} aria-hidden />
          </button>
        </div>
      )}
    </>
  );
}

// The Kitchen's own view of the menu: Service style, Food leaves the
// kitchen, the courses, planned quantities and prep tasks.
function KitchenMenuView({ event }: { event: FlowEvent }) {
  const tbdPlaceholder = useCopy("event-preparation.event-kitchen-menu-section.tbd.placeholder", "TBD");
  const coursePlaceholder = useCopy("event-preparation.event-kitchen-menu-section.course.placeholder", "Course");
  const qtyPlaceholder = useCopy("event-preparation.event-kitchen-menu-section.qty.placeholder", "Qty");
  const prepTaskPlaceholder = useCopy("event-preparation.event-kitchen-menu-section.prep-task.placeholder", "Prep task");
  const menu = useResource(["event-kitchen-menu", event.id], () => preparationApi.kitchenMenu(event.id));
  const dishes = useResource(["recipes", "active"], () => recipesApi.list());
  const staff = useResource(["staff"], () => staffApi.list());
  const { error, run } = useAction();
  const [draft, setDraft] = useState({ recipeId: "", course: "", quantity: "" });
  const [task, setTask] = useState({ title: "", assigneeId: "" });
  const print = usePrinting("printing-kitchen-sheet");
  if (menu.error) return <ErrorText message={menu.error} />;
  if (!menu.data) return <LoadingSkeleton />;
  const data: KitchenMenu = menu.data;
  const change = (action: () => Promise<KitchenMenu>) => run(async () => menu.replace(await action()));
  return (
    <>
      <CardActions>
        <span className="page-actions">
          <Button variant="outline" onClick={print}>
            <Printer size={14} />
            <T id="event-preparation.event-kitchen-menu-section.print">Print</T>
          </Button>
          {data.canEdit && (
            <RegenerateButton
              label={<T id="event-preparation.event-kitchen-menu-section.regenerate-kitchen-menu">Regenerate Kitchen Menu</T>}
              preview={(discard) => preparationApi.previewKitchen(event.id, discard)}
              apply={(discard) => change(() => preparationApi.regenerateKitchen(event.id, discard))}
            />
          )}
        </span>
      </CardActions>
      <ErrorText message={error} />
      <KitchenPrintSheet event={event} data={data} />
      <p>
        {data.servings !== null ? <Plural id="event-preparation.event-kitchen-menu-section.servings" count={data.servings} values={{ servings: data.servings }} one="{servings} serving" other="{servings} servings" /> : <T id="event-preparation.event-kitchen-menu-section.servings-not-set">Servings not set</T>}
        {data.serviceStyle && <T id="event-preparation.event-kitchen-menu-section.service-style" values={{ style: data.serviceStyle }}>{" · Service style: {style}"}</T>}
        {data.venueArrivalAt && <T id="event-preparation.event-kitchen-menu-section.crew-arrives" values={{ time: time(utcToBusinessTime(new Date(data.venueArrivalAt)).time) }}>{" · Crew arrives {time}"}</T>}
      </p>
      {data.canEdit ? (
        <FormField label={<T id="event-preparation.event-kitchen-menu-section.food-leaves-the-kitchen">Food Leaves the Kitchen</T>}>
          <TimeInput aria-label="Food Leaves the Kitchen"
            value={data.leavesKitchenTime ?? ""}
            onChange={(e) =>
              void change(() => preparationApi.setLeavesKitchen(event.id, e.target.value || null))
            }
          />
        </FormField>
      ) : (
        data.leavesKitchenTime && <p><T id="event-preparation.event-kitchen-menu-section.food-leaves-the-kitchen-at" values={{ leavesKitchenTime: time(data.leavesKitchenTime) }}>{"Food leaves the kitchen at {leavesKitchenTime}."}</T></p>
      )}
      {!data.exists && <p className="muted"><T id="event-preparation.event-kitchen-menu-section.no-kitchen-menu-yet-start">No menu yet. Add a dish.</T></p>}
      {/* a menu item has no yield and no ingredients, so it is never listed. */}
      {data.courses.flatMap((course) => course.lines).some((line) => !line.scalable && line.kind === "recipe") && (
        <div role="status" className="planning-conflict warning">
          <strong><T id="event-preparation.event-kitchen-menu-section.dishes-without-a-yield-excluded">Dishes without a yield — excluded from ingredient requirements:</T></strong>{" "}
          {data.courses.flatMap((course) => course.lines).filter((line) => !line.scalable && line.kind === "recipe")
            .map((line) => line.name).join(", ")}
        </div>
      )}
      {data.courses.map((course) => (
        <div key={course.course} className="kitchen-course">
          <h3>{course.course}</h3>
          <ul className="kitchen-lines">
            {course.lines.map((line) => (
              <li key={line.id} data-tbd={line.tbd || undefined}>
                <span className="pull-name">
                  <strong><RecordBubble kind="recipe" id={line.recipeId}>{line.name}</RecordBubble></strong>
                  {!line.generated && <AddedTag by={line.addedBy} />}
                  {line.plannedQuantity !== null && line.scalable && (
                    <small><Link to={`/recipes/${line.recipeId}?servings=${line.plannedQuantity}#scale`}><Plural id="event-preparation.event-kitchen-menu-section.method-and-ingredients-for-servings" count={line.plannedQuantity} values={{ plannedQuantity: line.plannedQuantity }} one="Method and ingredients for {plannedQuantity} serving" other="Method and ingredients for {plannedQuantity} servings" /></Link></small>
                  )}
                  <small>
                    {[
                      line.dietaryTags.join(", "),
                      line.allergens.length ? `Allergens: ${line.allergens.join(", ")}` : null,
                      line.notes,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </span>
                {data.canEdit
                  ? <DisplayPick line={line} onChange={(display) => void change(() => preparationApi.updateKitchenLine(event.id, line.id, { display }))} />
                  : <span className="kitchen-line-display">{displayText(line)}</span>}
                {data.canEdit ? (
                  <input
                    className="pull-quantity"
                    aria-label={`Planned Quantity of ${line.name}`}
                    inputMode="decimal"
                    placeholder={tbdPlaceholder} data-copy-id="event-preparation.event-kitchen-menu-section.tbd.placeholder"
                    defaultValue={line.plannedQuantity ?? ""}
                    onBlur={(e) => {
                      const text = e.target.value.trim();
                      const next = text === "" ? null : Number(text);
                      if (next !== null && !Number.isFinite(next)) return;
                      if (next !== line.plannedQuantity)
                        void change(() =>
                          preparationApi.updateKitchenLine(event.id, line.id, { plannedQuantity: next }),
                        );
                    }}
                  />
                ) : (
                  <span className="pull-quantity">{line.plannedQuantity ?? <T id="event-preparation.event-kitchen-menu-section.tbd">TBD</T>}</span>
                )}
                {data.canEdit && (
                  <Button
                    variant="destructive-ghost"
                    aria-label={`Remove ${line.name}`}
                    onClick={() => void run(() => removeKitchenLine(event.id, line.id))}
                  >
                    <Trash2 size={14} />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {data.canEdit && (
        <form
          className="pull-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (!draft.recipeId) return;
            const quantity = draft.quantity.trim() === "" ? null : Number(draft.quantity);
            void change(async () => {
              const next = await preparationApi.addKitchenLine(event.id, {
                recipeId: draft.recipeId,
                course: draft.course,
                plannedQuantity: quantity !== null && Number.isFinite(quantity) ? quantity : data.servings,
              });
              setDraft({ recipeId: "", course: draft.course, quantity: "" });
              return next;
            });
          }}
        >
          <Dropdown
            searchable
            aria-label="New Dish"
            value={draft.recipeId}
            placeholder={<T id="event-preparation.event-kitchen-menu-section.choose-a-dish">Choose a dish</T>}
            options={(dishes.data ?? []).map(recipePickOption)}
            onValueChange={(recipeId) => setDraft({ ...draft, recipeId })}
          />
          <input
            aria-label="New Dish Course"
            placeholder={coursePlaceholder} data-copy-id="event-preparation.event-kitchen-menu-section.course.placeholder"
            maxLength={100}
            value={draft.course}
            onChange={(e) => setDraft({ ...draft, course: e.target.value })}
          />
          <input
            aria-label="New Dish Quantity"
            placeholder={qtyPlaceholder} data-copy-id="event-preparation.event-kitchen-menu-section.qty.placeholder"
            inputMode="decimal"
            value={draft.quantity}
            onChange={(e) => setDraft({ ...draft, quantity: e.target.value })}
          />
          <Button type="submit" variant="outline">
            <Plus size={14} />
            <T id="event-preparation.event-kitchen-menu-section.add-dish">Add Dish</T>
          </Button>
        </form>
      )}
      <div className="kitchen-tasks">
        <h3><T id="event-preparation.event-kitchen-menu-section.kitchen-tasks">Kitchen Tasks</T></h3>
        {data.tasks.length === 0 ? (
          <p className="muted"><T id="event-preparation.event-kitchen-menu-section.no-kitchen-tasks-yet">No kitchen tasks yet.</T></p>
        ) : (
          <ul>
            {data.tasks.map((t) => (
              <li key={t.id}>
                {t.title} <small>{t.assignees.map((a) => a.name).join(", ") || <T id="event-preparation.event-kitchen-menu-section.unassigned">Unassigned</T>}</small>
              </li>
            ))}
          </ul>
        )}
        {data.canAssign && (
          <form
            className="pull-add"
            onSubmit={(e) => {
              e.preventDefault();
              if (!task.title.trim()) return;
              void run(async () => {
                await tasksApi.create({
                  title: task.title.trim(),
                  type: "kitchen",
                  eventId: event.id,
                  assigneeIds: task.assigneeId ? [task.assigneeId] : [],
                });
                setTask({ title: "", assigneeId: "" });
                menu.replace(await preparationApi.kitchenMenu(event.id));
              });
            }}
          >
            <input
              aria-label="Kitchen Task Title"
              placeholder={prepTaskPlaceholder} data-copy-id="event-preparation.event-kitchen-menu-section.prep-task.placeholder"
              maxLength={200}
              value={task.title}
              onChange={(e) => setTask({ ...task, title: e.target.value })}
            />
            <Dropdown
              aria-label="Kitchen Task Assignee"
              value={task.assigneeId}
              onChange={(e) => setTask({ ...task, assigneeId: e.target.value })}
            >
              <option value="">Unassigned</option>
              {(staff.data ?? [])
                .filter((member) => member.active)
                .map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
            </Dropdown>
            <Button type="submit" variant="outline">
              <Plus size={14} />
              <T id="event-preparation.event-kitchen-menu-section.assign-prep">Assign Prep</T>
            </Button>
          </form>
        )}
      </div>
    </>
  );
}
