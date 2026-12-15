import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import "./email-text.css";

// An email address on a record page. It stays on one line, cut with
// "…" when it is too long for its box, so it never breaks mid-word; the whole
// address shows on hover, and the copy button puts it on the clipboard.
export function EmailText({ email }: { email: string | null | undefined }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  if (!email) return <>—</>;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(email);
      setCopied(true);
    } catch {
      // No clipboard (an insecure page or a refused permission): the address
      // is still there to select.
    }
  };
  return (
    <span className="email-text">
      <span className="email-text__value" title={email}>{email}</span>
      <button type="button" className="email-text__copy" data-row-control
        aria-label={copied ? `Copied ${email}` : `Copy ${email}`} title={copied ? "Copied" : "Copy email"}
        onClick={(event) => { event.stopPropagation(); void copy(); }}>
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      </button>
    </span>
  );
}
