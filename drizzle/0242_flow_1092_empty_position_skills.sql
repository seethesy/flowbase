-- FLOW-1092: Staff positions no longer suggest skills, so their links go. The
-- skills themselves, and the skills people have, stay as they are. The empty
-- table is dropped by a later release: the one serving now still reads it.
DELETE FROM "position_skills";
