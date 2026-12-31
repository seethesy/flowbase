import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useErrorSound } from "../../app/sounds";
import { usageErrorShown } from "../../app/usage";

// Given by a part of a page that folds: opens it, so an error inside is seen.
export const ErrorFoldContext = createContext<(() => void) | null>(null);

// The screen error line: an alert paragraph, or nothing when there
// is no message. It plays the error sound as it appears, and App usage
// analytics counts it (its code, never its text).
export function ErrorText({ message }: { message: ReactNode }) {
  useErrorSound(message);
  const key = typeof message === "string" || typeof message === "number" ? message : Boolean(message);
  const unfold = useContext(ErrorFoldContext);
  useEffect(() => {
    if (key) usageErrorShown();
  }, [key]);
  useEffect(() => {
    if (key) unfold?.();
  }, [key, unfold]);
  return message ? (
    <p role="alert" className="error-message">
      {message}
    </p>
  ) : null;
}
