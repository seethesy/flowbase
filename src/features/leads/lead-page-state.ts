// A lead that has an event opens the event, and /leads/:id moves on to it. The
// event's Lead chip is the one way to the lead page itself: it leaves this on
// the history entry, which a reload and the browser's Back and Forward keep and
// a copied or typed address doesn't carry.
export const leadPageState = { leadPage: true };
export const asksForLeadPage = (state: unknown) => Boolean((state as Partial<typeof leadPageState> | null)?.leadPage);
