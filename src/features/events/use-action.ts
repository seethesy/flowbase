import { useState } from "react";

// Runs a card's saves: what went wrong with the last one is its error, to show.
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
