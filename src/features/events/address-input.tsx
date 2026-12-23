import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { clsx } from "clsx";
import { placesApi } from "../../services/places";
import { SuggestionList } from "../common/suggestion-list";
import { PLACES_MIN_LENGTH, type PlaceSuggestion } from "../../../shared/places";
import "./address-input.css";

// Address autofill: a plain address box that, after a 250 ms pause
// on 3+ characters, lists up to 5 Google Maps places under it in the app's
// dropdown list. Picking one fills the box with the place's full address;
// typing freely and saving without picking keeps the typed text. When the
// Worker has no key or Google fails, no list appears and it stays a text box.
// One session token covers the typing up to a pick, so Google bills one pick
// as one session.

const PAUSE_MS = 250;

type Props = {
  value: string;
  onChange: (value: string) => void;
  "aria-label"?: string;
  id?: string;
  // A textarea with this many rows in place of a one-line input.
  rows?: number;
  autoFocus?: boolean;
  placeholder?: string;
};

const newSession = () => crypto.randomUUID();

export function AddressInput({ value, onChange, rows, id, autoFocus, placeholder, ...props }: Props) {
  const listId = useId();
  const boxRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const session = useRef<string | null>(null);
  const asked = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const close = useCallback(() => {
    setOpen(false);
    setActive(-1);
  }, []);

  const lookUp = (text: string) => {
    clearTimeout(timer.current);
    const q = text.trim();
    const ask = ++asked.current;
    if (q.length < PLACES_MIN_LENGTH) {
      setSuggestions([]);
      close();
      return;
    }
    timer.current = setTimeout(() => {
      session.current ??= newSession();
      placesApi
        .autocomplete(q, session.current)
        .then(({ suggestions: found }) => {
          if (ask !== asked.current) return;
          setSuggestions(found);
          setActive(-1);
          setOpen(found.length > 0 && document.activeElement === boxRef.current);
        })
        .catch(() => {
          if (ask === asked.current) close();
        });
    }, PAUSE_MS);
  };

  const pick = async (suggestion: PlaceSuggestion) => {
    clearTimeout(timer.current);
    asked.current++;
    close();
    const token = session.current ?? newSession();
    session.current = null;
    const fallback = [suggestion.main, suggestion.secondary].filter(Boolean).join(", ");
    onChange(fallback);
    try {
      const { address } = await placesApi.details(suggestion.placeId, token);
      if (address) onChange(address);
    } catch {
      // Keep the suggestion's own text.
    }
  };

  const keyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (!open || !suggestions.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => (current + step + suggestions.length) % suggestions.length);
    } else if (event.key === "Enter" && active >= 0) {
      event.preventDefault();
      void pick(suggestions[active]);
    }
  };

  const shared = {
    id,
    autoFocus,
    placeholder,
    "aria-label": props["aria-label"],
    role: "combobox",
    "aria-autocomplete": "list" as const,
    "aria-expanded": open,
    "aria-controls": open ? listId : undefined,
    "aria-activedescendant": open && active >= 0 ? `${listId}-${active}` : undefined,
    autoComplete: "off",
    value,
    onChange: (event: { target: { value: string } }) => {
      onChange(event.target.value);
      lookUp(event.target.value);
    },
    onKeyDown: keyDown,
    onBlur: close,
  };

  return (
    <>
      {rows ? <textarea ref={boxRef} rows={rows} {...shared} /> : <input ref={boxRef} {...shared} />}
      {open && (
        <SuggestionList box={boxRef} id={listId} label={props["aria-label"] ?? ""} className="address-suggestions" onClose={close}>
          {suggestions.map((suggestion, index) => (
            <div
              key={suggestion.placeId}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              className={clsx("fb-select-option", index === active && "is-active")}
              onPointerMove={() => setActive(index)}
              onClick={() => void pick(suggestion)}
            >
              <span className="address-suggestions__main">{suggestion.main}</span>
              {suggestion.secondary && <span className="address-suggestions__secondary">{suggestion.secondary}</span>}
            </div>
          ))}
        </SuggestionList>
      )}
    </>
  );
}
