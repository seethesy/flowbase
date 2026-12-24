import { useState } from "react";
import { EyeOff } from "lucide-react";
import { EmptyState } from "../../components/shared/empty-state";
import { ErrorText } from "../../components/shared/error-text";
import type { LayoutDoc } from "../../../shared/layout";
import { layoutQueryKey, T, useLiveEdit } from "../copy";
import { queryClient } from "../queryClient";
import type { BuiltinBlock } from "./layout-state";

// A page whose saved layout hides or deleted every card: whoever may edit
// layouts can bring the cards back here, saved at once; anyone else (and
// "Preview as…" a role) is told whom to ask. `heading`: the page's own message,
// not one of a grid inside a card.
export function AllCardsHidden({ pageKey, doc, builtins, heading }: { pageKey: string; doc: LayoutDoc; builtins: BuiltinBlock[]; heading: boolean }) {
  const live = useLiveEdit();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  if (!live.canEditLayout || live.previewRole)
    return <EmptyState heading={heading} icon={EyeOff} title={<T id="shared.all-cards-hidden.ask">Nothing to show here. Ask an Admin to check this page's layout.</T>} />;
  const showAll = async () => {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      // The grid's editing operations and the layout API load only when they are needed.
      const [{ showAllCards }, { layoutApi }] = await Promise.all([import("../../../shared/page-grid-edit"), import("../../services/layout")]);
      queryClient.setQueryData(layoutQueryKey(pageKey), await layoutApi.save(pageKey, showAllCards(doc, builtins)));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save. Please retry.");
      setSaving(false);
    }
  };
  return (
    <>
      <EmptyState heading={heading} icon={EyeOff} title={<T id="shared.all-cards-hidden.title">Every card on this page is hidden.</T>}
        action={{ label: <T id="shared.all-cards-hidden.show">Show All Cards</T>, onClick: () => void showAll() }} />
      <ErrorText message={error} />
    </>
  );
}
