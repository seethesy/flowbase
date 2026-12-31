import { useState } from "react";
import {
  CALENDAR_ME,
  calendarFilterFromParams,
  calendarFilterToParams,
  calendarGroupStatuses,
  calendarLayerLabels,
  calendarLayerPermissions,
  calendarLayers,
  calendarStatusGroupLabels,
  calendarStatusGroups,
  emptyCalendarFilter,
  hasCalendarFilterParams,
  type CalendarEvent,
  type CalendarFilter,
  type CalendarLayer,
} from "../../../shared/calendar";
import { roles, type Role } from "../../../shared/access";
import { calendarApi } from "../../services/core";
import { googleCalendarApi } from "../../services/google-calendar";
import { roleLabel } from "../../services/users";
import { LabelT, Plural, T } from "../../app/copy";
import { FilterItem } from "../../app/live-edit/layout-row";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { filterCount, type FilterState } from "../../components/filter-row";
import { ErrorText, FilterBar } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { EventStatusName } from "../../components/ui/status-pill";

// A filter's options from the values in view, keeping the chosen ones (a saved
// view or a link may name one that isn't in this range).
function filterOptions(values: { value: string; label: string }[], chosen: string[]) {
  const byValue = new Map(values.filter((option) => option.value).map((option) => [option.value, option.label]));
  for (const value of chosen) if (!byValue.has(value) && value !== CALENDAR_ME) byValue.set(value, value);
  return [...byValue].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
}

// The calendar's filters and layers: what is chosen, and the filter bar with
// the Admin's default view per role. `bar` is the FilterBar element itself, not
// a component around it: the Calendar card is a card of parts, and its parts
// row (src/app/live-edit/layout-row.tsx) finds the bar by the filters in it.
export function useCalendarFilters({ params, set, events, owners, userId }: {
  params: URLSearchParams;
  // Writes values into the address.
  set: (changes: Record<string, string>) => void;
  // The range's events and owners, which give the filters their options.
  events: CalendarEvent[];
  owners: { id: string; name: string }[];
  userId: string;
}) {
  const { can } = usePermissions();
  // Default views: with no filter in the address, the calendar shows
  // the Admin's default for the viewer's role, else the built-in one, without
  // writing it into the address. Changing any filter then writes
  // the whole set there, so the link reproduces what is shown.
  const views = useResource(["calendar-views"], calendarApi.views);
  const explicit = hasCalendarFilterParams(params);
  const filter = explicit ? calendarFilterFromParams(params) : (views.data?.view ?? emptyCalendarFilter());
  // Layers live in state, so a check shows at once; the address follows (a URL
  // update lands a moment later and would let the box flip back first).
  // Until the viewer picks some, the default view's layers show.
  const [pickedLayers, setLayers] = useState(() => (explicit ? new Set(calendarFilterFromParams(params).layers) : null));
  const defaultLayers = calendarLayers.filter((layer) => views.data?.view.layers.includes(layer));
  const layers = pickedLayers ?? new Set(defaultLayers);
  const current: CalendarFilter = { ...filter, layers: calendarLayers.filter((layer) => layers.has(layer)) };
  // My Google Calendar: on by default once connected; "?gcal=0"
  // keeps it off.
  const googleResult = params.get("google") ?? "";
  const [googleOn, setGoogleOn] = useState(() => googleResult === "connected" || params.get("gcal") !== "0");
  const google = useResource(["google-calendar"], googleCalendarApi.status);
  const googleConnected = Boolean(google.data?.connected && !google.data.needsReconnect);
  const googleShown = googleOn && googleConnected;
  const setFilter = (key: Exclude<keyof CalendarFilter, "layers">, values: string[]) =>
    set({ ...calendarFilterToParams(current), [key]: values.join(",") });
  // Clear empties the filters (layers stay), written to the address
  // so the role's default view doesn't come back.
  const filterKeys = ["status", "type", "owner"] as const;
  const filters: FilterState = {
    value: Object.fromEntries(filterKeys.map((key) => [key, filter[key]])),
    empty: Object.fromEntries(filterKeys.map((key) => [key, []])),
    apply: (value) => set(calendarFilterToParams({
      ...current,
      ...Object.fromEntries(filterKeys.map((key) => [key, Array.isArray(value[key]) ? (value[key] as string[]) : []])),
    } as CalendarFilter)),
    // Clear leaves the layers; off the bar they are the default view's.
    also: {
      value: { layers: current.layers, google: googleOn },
      empty: { layers: views.data ? defaultLayers : current.layers, google: true },
      apply: (value) => pickLayers(value.layers as CalendarLayer[], Boolean(value.google)),
    },
  };
  // The layers dropdown: the calendar layers, and My Google Calendar
  // when it is connected. Google keeps its own "?gcal=0" switch.
  const pickLayers = (next: CalendarLayer[], withGoogle: boolean) => {
    setLayers(new Set(next));
    const gcal: Record<string, string> = googleConnected || withGoogle !== googleOn ? { gcal: withGoogle ? "" : "0", google: "" } : {};
    setGoogleOn(withGoogle);
    set({ ...calendarFilterToParams({ ...current, layers: next }), ...gcal });
  };
  const chooseLayers = (chosen: string[]) =>
    pickLayers(calendarLayers.filter((layer) => chosen.includes(layer)), googleConnected ? chosen.includes("google") : googleOn);

  const [viewMessage, setViewMessage] = useState("");
  const [viewError, setViewError] = useState("");
  const saveView = async (save: () => Promise<unknown>, message: string) => {
    setViewError("");
    setViewMessage("");
    try {
      await save();
      views.reload();
      setViewMessage(message);
    } catch (cause) {
      setViewError((cause as Error).message);
    }
  };

  const chosenLayers = [...calendarLayers.filter((layer) => layers.has(layer)), ...(googleShown ? ["google"] : [])];
  const meOption = { value: CALENDAR_ME, label: <T id="calendar.calendar-page.me">Me</T>, text: "Me" };
  const typeOptions = filterOptions(events.map((event) => ({ value: event.eventType, label: event.eventType })), filter.type);

  // The Admin's role defaults; there are no personal saved views.
  // They sit in a Saved views menu, one "Save as default for …" per role.
  const roleDefaults = views.data?.roles ?? null;
  const viewControls = roleDefaults && (
      <div className="calendar-views" data-testid="calendar-views">
        {(
          <Dropdown
            variant="filter"
            aria-label="Saved Views"
            data-testid="calendar-role-default"
            value=""
            placeholder={<T id="calendar.calendar-page.saved-views">Saved Views</T>}
            options={roles.map((role) => ({
              value: role,
              label: (
                <>
                  <T id="calendar.calendar-page.save-default-for" values={{ role: roleLabel(role) }}>{"Save As Default for {role}"}</T>
                  {roleDefaults[role] && <small> <T id="calendar.calendar-page.role-has-default">(has a default)</T></small>}
                </>
              ),
              text: `Save As Default for ${roleLabel(role)}`,
            }))}
            onValueChange={(role) => {
              if (!role) return;
              void saveView(() => calendarApi.saveRole(role as Role, current), `Saved as the default view for ${roleLabel(role)}.`);
            }}
          />
        )}
        {viewMessage && <span role="status" className="muted">{viewMessage}</span>}
        <ErrorText message={viewError} />
      </div>
  );

  const bar = (
    <FilterBar table="events.event-table" actionsOf="calendar.page.calendar" state={filters} views={false} savedViews={viewControls}>
      <FilterItem id="status" name="Status">
        <Dropdown
          multiple
          checkboxes
          searchable
          variant="filter"
          aria-label="Status"
          data-testid="calendar-status"
          value={filter.status}
          className={filter.status.length ? "is-filtering" : undefined}
          summary={filterCount("Status", filter.status)}
          placeholder={<T id="calendar.calendar-page.all-statuses">All Statuses</T>}
          options={calendarStatusGroups.map((value) => ({
            value,
            label: <EventStatusName status={calendarGroupStatuses[value][0]} />,
            text: calendarStatusGroupLabels[value],
          }))}
          onValueChange={(next) => setFilter("status", next)}
        />
      </FilterItem>
      <FilterItem id="type" name="Event Type">
        <Dropdown
          multiple
          checkboxes
          searchable
          variant="filter"
          aria-label="Event Type"
          data-testid="calendar-type"
          value={filter.type}
          className={filter.type.length ? "is-filtering" : undefined}
          summary={filterCount("Event Type", filter.type)}
          placeholder={<T id="calendar.calendar-page.all-event-types">All Event Types</T>}
          options={typeOptions}
          onValueChange={(next) => setFilter("type", next)}
        />
      </FilterItem>
      <FilterItem id="owner" name="Owner">
        <Dropdown
          multiple
          checkboxes
          searchable
          variant="filter"
          aria-label="Owner"
          data-testid="calendar-owner"
          value={filter.owner}
          className={filter.owner.length ? "is-filtering" : undefined}
          summary={filterCount("Owner", filter.owner)}
          placeholder={<T id="calendar.calendar-page.all-owners">All Owners</T>}
          options={[meOption, ...owners.filter((person) => person.id !== userId).map((person) => ({ value: person.id, label: person.name }))]}
          onValueChange={(next) => setFilter("owner", next)}
        />
      </FilterItem>
      <FilterItem id="layers" name="Layers">
        <Dropdown
          multiple
          checkboxes
          searchable
          variant="filter"
          aria-label="Layers"
          data-testid="calendar-layers"
          value={chosenLayers}
          summary={
            <Plural id="calendar.calendar-page.show-layers" count={chosenLayers.length} one="Show: {count} Layer" other="Show: {count} Layers" />
          }
          options={[
            ...calendarLayers
              .filter((layer) => (calendarLayerPermissions[layer] ?? []).every((action) => can(action)))
              .map((layer) => ({
                value: layer,
                label: (
                  <span className="calendar-layer-option">
                    <span className={`calendar-swatch calendar-swatch-${layer}`} aria-hidden="true" />
                    <LabelT id="labels.calendar-layer" value={layer}>{calendarLayerLabels[layer]}</LabelT>
                  </span>
                ),
                text: calendarLayerLabels[layer],
              })),
            ...(googleConnected
              ? [{ value: "google", label: <T id="calendar.google.my-google-calendar">My Google Calendar</T>, text: "My Google Calendar" }]
              : []),
          ]}
          onValueChange={chooseLayers}
        />
      </FilterItem>
    </FilterBar>
  );
  return { filter, layers, googleShown, bar };
}
