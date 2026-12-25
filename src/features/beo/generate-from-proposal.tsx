import { useRef, useState } from "react";
import { useNavigate } from "../../app/use-navigate";
import { Plus } from "lucide-react";
import { proposalsApi } from "../../services/proposals";
import { ApiRequestError } from "../../services/core";
import { Button } from "../../components/shared";
import { T } from "../../app/copy";

type Generating = {
  // Its current version isn't reviewed yet: the review goes first.
  onNeedsReview: () => void;
  // Someone else made the event's BEO meanwhile, or the proposal changed.
  onChanged: () => void;
  setError: (message: string) => void;
};

// Makes the BEO of a proposal's event and lands on its page. One at a time: a
// second press while it works does nothing, and the server makes one BEO
// whoever presses.
export function useGenerateBeo({ onNeedsReview, onChanged, setError }: Generating) {
  const navigate = useNavigate();
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const generate = async (proposal: { id: string; eventId: string }) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      const beo = await proposalsApi.generateBeo(proposal.id);
      navigate(`/events/${proposal.eventId}/beo/${beo.id}`);
    } catch (cause) {
      const code = cause instanceof ApiRequestError ? cause.code : "";
      if (code === "MAPPING_REQUIRED") onNeedsReview();
      else {
        if (code !== "BEO_EXISTS") setError((cause as Error).message);
        onChanged();
      }
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  return { busy, generate };
}

export function GenerateBeoButton({ busy, disabled, onClick }: { busy: boolean; disabled?: boolean; onClick?: () => void }) {
  return (
    <Button variant="outline" type="button" aria-busy={busy || undefined} disabled={busy || disabled} onClick={onClick}>
      {busy ? <T id="beo.generate-from-proposal.working">Generating…</T>
        : <><Plus size={14} aria-hidden /><T id="beo.generate-from-proposal.button">Generate BEO</T></>}
    </Button>
  );
}
