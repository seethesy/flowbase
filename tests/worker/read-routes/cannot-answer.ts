// GET routes that can't answer 200 in this test, each with the reason.
export const cannotAnswer: Record<string, string> = {
  "/api/calendar/feed/*": "The calendar feed is gone: it always answers 410.",
  "/api/google-calendar/callback": "Google sends people here with a code; it always answers with a redirect.",
  "/api/google-calendar/events": "Reads the events from Google.",
};
