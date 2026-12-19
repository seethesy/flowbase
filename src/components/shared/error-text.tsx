import type { ReactNode } from "react";
import { useErrorSound } from "../../app/sounds";

// The screen error line: an alert paragraph, or nothing when there
// is no message. It plays the error sound as it appears.
export function ErrorText({ message }: { message: ReactNode }) {
  useErrorSound(message);
  return message ? (
    <p role="alert" className="error-message">
      {message}
    </p>
  ) : null;
}
