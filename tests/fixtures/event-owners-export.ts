// A synthetic events export for the Event owners importer, in the
// real file's layout: Status, Date & Time ("Mon D, YYYY, h:mm AM"), Event, an
// unlabelled column D with the owner's first name(s), then columns the importer
// ignores (Salesperson included). Invented titles and names only (ADR-27).
export const eventOwnersCsv = [
  "Status,Date & Time,Event,,Guests,Service type,Address,Salesperson,Documents",
  // 2: two names: a Decision between both users.
  "Closed,\"Dec 5, 2026, 7:00 PM\",Sample Movie Night,\"Wrenna, Orsolya\",60,Buffet,1 Sample St,Someone Else,Proposal",
  // 3: the same title on another date; a Marketing owner.
  "Closed,\"Dec 12, 2026, 7:00 PM\",Sample Movie Night,Orsolya,55,Buffet,1 Sample St,,",
  // 4: an event with a signed contract and an owner already: overwritten.
  "Preparation,\"Jan 9, 2027, 6:30 PM\",Sample Gala Dinner,Pell,120,Plated,2 Sample Ave,Someone Else,BEO",
  // 5: already owned by that user (any case): skipped.
  "Closed,\"Feb 2, 2027, 11:00 AM\",Sample Brunch,wrenna,30,Stations,,,",
  // 6: no event with that name on that day.
  "Closed,\"Feb 3, 2027, 11:00 AM\",Sample Missing Party,Wrenna,30,Stations,,,",
  // 7: a name no user has.
  "Closed,\"Mar 4, 2027, 5:00 PM\",Sample Brunch Two,Nobodyhere,20,Buffet,,,",
  // 8: a name two users share.
  "Inquiry,\"Mar 5, 2027, 12:00 PM\",Sample Lunch,Tamsin,15,Buffet,,,",
].join("\r\n");
