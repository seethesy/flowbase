-- Lost reasons: the same values as defaultListValues in shared/settings.ts.
-- Admin changes them on the Settings screen.
INSERT INTO "list_values" ("list_key", "label", "sort_order") VALUES
	('lost_reason', 'Price', 0),
	('lost_reason', 'Chose Another Caterer', 1),
	('lost_reason', 'Date Not Available', 2),
	('lost_reason', 'Event Canceled', 3),
	('lost_reason', 'No Response', 4),
	('lost_reason', 'Other', 5);
