import { useEffect, useState } from "react";
import type { KitchenEventMenu } from "../../../shared/kitchen-overview";

// A dish taken off the event's menu leaves its Kitchen BEO without a trace, also
// one the kitchen changed. The page says so once: this browser remembers the dishes
// each event's Kitchen BEO showed last, and what is gone since is named.

const KEY = "flowbase.kitchen-beo.dishes";
// The events remembered, the latest opened last.
const MAX_EVENTS = 60;
type Seen = [eventId: string, dishes: Record<string, string>][];

function read(): Seen {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(stored) ? (stored as Seen).filter((each) => Array.isArray(each) && typeof each[0] === "string" && each[1] !== null && typeof each[1] === "object") : [];
  } catch {
    return [];
  }
}

// The names of the dishes gone since this event's were last remembered; remembers
// the ones it has now.
export function dishesGone(eventId: string, dishes: readonly Pick<KitchenEventMenu["dishes"][number], "id" | "name">[]): string[] {
  const seen = read();
  const before = seen.find(([id]) => id === eventId)?.[1] ?? {};
  const now = Object.fromEntries(dishes.map((dish) => [dish.id, dish.name]));
  try {
    window.localStorage.setItem(KEY, JSON.stringify([...seen.filter(([id]) => id !== eventId), [eventId, now]].slice(-MAX_EVENTS)));
  } catch {
    // Not remembered: a later removal isn't named here.
  }
  return Object.entries(before).filter(([id]) => !(id in now)).map(([, name]) => name);
}

// The dishes to name on the page, until `dismiss` or until it is left.
export function useRemovedDishes(menu: Pick<KitchenEventMenu, "eventId" | "dishes"> | undefined): { names: string[]; dismiss: () => void } {
  const [gone, setGone] = useState<{ eventId: string; names: string[] }>({ eventId: "", names: [] });
  const eventId = menu?.eventId;
  const dishes = menu?.dishes;
  useEffect(() => {
    if (!eventId || !dishes) return;
    const names = dishesGone(eventId, dishes);
    setGone((shown) => (shown.eventId === eventId ? (names.length ? { eventId, names: [...shown.names, ...names] } : shown) : { eventId, names }));
  }, [eventId, dishes]);
  return { names: gone.eventId === eventId ? gone.names : [], dismiss: () => setGone((shown) => ({ ...shown, names: [] })) };
}
