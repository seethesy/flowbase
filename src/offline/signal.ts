const LOOK_AGAIN = 30_000;

// Calls back when the signal may be back: the browser says so, the page is looked at
// again, and now and then while it is, as neither is sure to be told. Answers with
// how to stop.
export function onSignal(back: () => void): () => void {
  const look = () => { if (document.visibilityState === "visible" && navigator.onLine) back(); };
  window.addEventListener("online", back);
  document.addEventListener("visibilitychange", look);
  const timer = window.setInterval(look, LOOK_AGAIN);
  return () => {
    window.removeEventListener("online", back);
    document.removeEventListener("visibilitychange", look);
    window.clearInterval(timer);
  };
}
