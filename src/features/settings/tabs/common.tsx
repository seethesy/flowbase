import { useState } from "react";
import { ErrorText } from "../../../components/shared";

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Unable to save. Please retry.";

export function useSaveState() {
  const [state, setState] = useState<SaveState>({ busy: false, error: "", notice: "" });
  const run = async (work: () => Promise<unknown>, notice: string) => {
    setState({ busy: true, error: "", notice: "" });
    try {
      await work();
      setState({ busy: false, error: "", notice });
      return true;
    } catch (error) {
      setState({ busy: false, error: messageOf(error), notice: "" });
      return false;
    }
  };
  return { ...state, run, fail: (error: string) => setState({ busy: false, error, notice: "" }) };
}

export type SaveState = { busy: boolean; error: string; notice: string };

export function SaveMessages({ error, notice }: { error: string; notice: string }) {
  return (
    <>
      <ErrorText message={error} />
      {notice && <p role="status">{notice}</p>}
    </>
  );
}
