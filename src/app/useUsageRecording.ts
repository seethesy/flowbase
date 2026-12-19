import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { screenFor } from "../../shared/app-usage";
import { usageApi } from "../services/app-usage";
import { useBusinessSettings } from "../services/settings";
import { queryClient } from "./queryClient";
import { usageRecorder } from "./usage";

// How often the recorder checks for idleness and sends what's due (it sends
// at most every FLUSH_MS).
const TICK_MS = 15_000;
export const usageStatusKey = ["app-usage-status"];

const editing = () => document.body.classList.contains("workspace-editing") || document.body.classList.contains("live-editing");

// Records this tab's usage while the company collects. Rendered by the app
// shell only, so print views and the offline copies record nothing. A press
// is read for one thing: the data-usage name of the control pressed.
export function useUsageRecording() {
  const { pathname } = useLocation();
  const status = useQuery({ queryKey: usageStatusKey, queryFn: usageApi.status, staleTime: 10 * 60_000, retry: false }, queryClient);
  const collecting = status.data?.collecting === true;
  const idleMinutes = useBusinessSettings().defaults.idleCutoffMinutes;
  useEffect(() => {
    usageRecorder.setCollecting(collecting);
    return () => usageRecorder.setCollecting(false);
  }, [collecting]);
  useEffect(() => {
    usageRecorder.setScreen(screenFor(pathname));
  }, [pathname, collecting]);
  useEffect(() => {
    usageRecorder.setIdleCutoff(idleMinutes * 60_000);
  }, [idleMinutes]);
  useEffect(() => {
    if (!collecting) return;
    const onInput = () => usageRecorder.input();
    const onClick = (event: MouseEvent) => {
      if (editing() || !(event.target instanceof Element)) return;
      const name = event.target.closest("[data-usage]")?.getAttribute("data-usage");
      if (name) usageRecorder.click(name);
    };
    const onVisibility = () => {
      usageRecorder.setVisible(document.visibilityState === "visible");
      if (document.visibilityState === "hidden") void usageRecorder.flush(true);
    };
    const onPageHide = () => {
      usageRecorder.setVisible(false);
      void usageRecorder.flush(true);
    };
    const listen = { capture: true, passive: true };
    window.addEventListener("keydown", onInput, listen);
    window.addEventListener("pointerdown", onInput, listen);
    document.addEventListener("click", onClick, listen);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    const timer = window.setInterval(() => void usageRecorder.tick(), TICK_MS);
    return () => {
      window.removeEventListener("keydown", onInput, listen);
      window.removeEventListener("pointerdown", onInput, listen);
      document.removeEventListener("click", onClick, listen);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.clearInterval(timer);
    };
  }, [collecting]);
}
