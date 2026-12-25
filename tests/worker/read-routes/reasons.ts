// Routes that may do what this test refuses, each with a reason a reviewer can
// judge. Sorted by route.
//   whole  reads a table that grows with daily work from start to end
//   files  a row of a list carries more than one file link, or a picture
// "Not paged yet." marks a list to page once it is long: error reporting says
// when one answers more than 1,000 rows. A reason its route no longer needs
// fails the test too.
const later = "Not paged yet.";
const ownFiles = "A record's own files, opened from its page: each version has a link to show it and one to save it.";
const gallery = "A gallery: a photo has its small picture in the grid and its large one behind it.";

export const reasons: Record<string, { whole?: string; files?: string }> = {
  "/api/admin/system-status": { whole: "The failed jobs alone, which a Software Engineer runs again or clears." },
  "/api/admin/usage": { whole: "One row a day for each counted service, at most a few hundred a year." },
  "/api/analytics/cash-flow": { whole: "What every event still owes: an old unpaid invoice counts as much as a new one." },
  "/api/analytics/clients": { whole: "A client is new or returning by every event they ever had." },
  "/api/analytics/figures": { whole: "Adds up the events of any period a person picks, and those with no date." },
  "/api/analytics/forecast": { whole: "Every open lead and booked event ahead counts, whenever it came in." },
  "/api/analytics/lead-times": { whole: "Leads booked in any period a person picks; the booking date is worked out from each lead's history." },
  "/api/analytics/lost": { whole: "Leads lost in any period a person picks, and those with no date for it." },
  "/api/analytics/partners": { whole: "Adds up the bookings of any period a person picks for each venue and source." },
  "/api/analytics/scorecard": { whole: "Adds up the events of a whole year and the one before it." },
  "/api/analytics/vendor-prices/items": { whole: "Finds the latest price of each item in the catalog, however old it is." },
  "/api/app-usage/report": { whole: "The first booking of each lead, found in its status history, for any range a person picks." },
  "/api/attachments": { files: "A record's own files: each has its small picture, its large one and the file itself." },
  "/api/content/albums": { whole: later },
  "/api/content/events/:id": { files: "An event's own Content: each item has its small picture, its large one, its video and the file to save." },
  "/api/content/items": { whole: later, files: gallery },
  "/api/content/review": { whole: later, files: gallery },
  "/api/documents": { whole: later },
  "/api/documents/:id": { files: ownFiles },
  "/api/events/payments/all": { whole: later },
  "/api/home/dashboard": { whole: later },
  "/api/home/dashboard/:part": { whole: later },
  "/api/home/working-staff": { whole: later },
  "/api/invoices": { whole: later },
  "/api/marketing/designs": { whole: later, files: "A design's preview is a small picture kept with it, not a file." },
  "/api/marketing/events": { whole: later },
  "/api/marketing/orders": { whole: later },
  "/api/marketing/social-leads": { whole: later },
  "/api/notes/pinned": { whole: "The pages people pinned by hand, a handful in each space." },
  "/api/photos": { whole: later, files: gallery },
  "/api/proposals/:id": { files: ownFiles },
  "/api/proposals/contracts/all": { whole: later },
  "/api/proposals/files": { whole: later },
  "/api/sales": { whole: later },
  "/api/sales/overview": { whole: later },
  "/api/sales/reports": { whole: later },
  "/api/staff": { whole: later },
  "/api/staff-pay": { whole: "The pay exceptions a manager wrote by hand, any of which can change a rate." },
};
