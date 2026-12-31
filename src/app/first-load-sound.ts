import { FIRST_LOAD_PLAYED_KEY, FIRST_LOAD_SIGN_IN_KEY } from "../../shared/sounds";
import { onEntranceFade, type EntranceScreen } from "./entrance";
import { onSoundsApplied, soundRemembered } from "./sound-setting";
import { maySound, playSound, whenAudioRuns } from "./sounds";

// The first-load sound belongs to the first-load animation: it plays once for
// each one, as the dark screen starts to fade.
//   - A browser that blocks sound until the person presses something holds it
//     back: it then plays at the first press that lets audio start, and that
//     press's own sound gives way (sounds.ts, unlockAudio). Leaving the page
//     first gives it up.
//   - Several tabs open at once: one plays it, the others give it up.
//   - The sign-in page's sound is not followed by another on the first page
//     after it (signing in loads the app afresh).
//   - A browser that doesn't know the person's First-Load Sound choice yet waits
//     for the saved one, so it never plays for someone who switched it off.

// How long the tab that plays it keeps the others from playing it: its length.
const HOLD_MS = 2000;

const read = (storage: () => Storage, key: string): string | null => {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
};
const write = (storage: () => Storage, key: string, value: string | null) => {
  try {
    if (value === null) storage().removeItem(key);
    else storage().setItem(key, value);
  } catch {
    // No storage (private browsing): the sound still plays in this tab.
  }
};
const local = () => window.localStorage;
const session = () => window.sessionStorage;

// Another tab has played it since this page started to load.
const playedInAnotherTab = () => Number(read(local, FIRST_LOAD_PLAYED_KEY)) >= performance.timeOrigin;

// Runs `play` in one tab only. The lock settles two tabs that get here at the
// same moment; a refresh lets go of it, so the next load plays again.
async function inOneTab(play: () => void) {
  const claim = () => {
    if (playedInAnotherTab()) return false;
    write(local, FIRST_LOAD_PLAYED_KEY, String(Date.now()));
    play();
    return true;
  };
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) {
    claim();
    return;
  }
  await locks.request(FIRST_LOAD_PLAYED_KEY, { ifAvailable: true }, async (lock) => {
    if (lock && claim()) await new Promise((resolve) => setTimeout(resolve, HOLD_MS));
  });
}

// Started once, with the other sounds (sound-cues.ts). `takesPress` says
// whether a press is the one that starts the waiting sound.
export function startFirstLoadSound(): { takesPress: () => boolean; stop: () => void } {
  const afterSignIn = read(session, FIRST_LOAD_SIGN_IN_KEY) !== null;
  write(session, FIRST_LOAD_SIGN_IN_KEY, null);
  // The screen whose animation is still owed its sound.
  let due: EntranceScreen | null = null;
  let pressed = false;
  let stopWaiting: (() => void) | null = null;

  const giveUp = () => {
    due = null;
    stopWaiting?.();
    stopWaiting = null;
  };
  const play = () => {
    const screen = due;
    giveUp();
    if (!screen || !maySound("entrance")) return;
    void inOneTab(() => {
      playSound("entrance");
      if (screen === "sign-in") write(session, FIRST_LOAD_SIGN_IN_KEY, "1");
    }).catch(() => undefined);
  };
  // Nobody is signed in on the sign-in page, so there is no saved choice to wait for.
  const choiceKnown = () => pressed || due === "sign-in" || soundRemembered("firstLoadSound");
  const playWhenAudioRuns = () => {
    if (!due || stopWaiting || !choiceKnown()) return;
    if (!maySound("entrance")) return giveUp();
    // `play` may run at once, before there is anything to stop.
    const stop = whenAudioRuns(play);
    if (due) stopWaiting = stop;
  };

  const stops = [
    onEntranceFade((screen) => {
      if (screen === "shell" && afterSignIn) return;
      due = screen;
      playWhenAudioRuns();
    }),
    onSoundsApplied(() => {
      // The app is open: whoever signed in did so without another load.
      write(session, FIRST_LOAD_SIGN_IN_KEY, null);
      playWhenAudioRuns();
    }),
  ];
  // A page kept by the browser for Back comes back without its animation.
  window.addEventListener("pagehide", giveUp);
  return {
    takesPress: () => {
      if (!due) return false;
      if (playedInAnotherTab() || !maySound("entrance")) {
        giveUp();
        return false;
      }
      pressed = true;
      playWhenAudioRuns();
      return true;
    },
    stop: () => {
      giveUp();
      window.removeEventListener("pagehide", giveUp);
      stops.forEach((stop) => stop());
    },
  };
}
