-- Message sounds start as each person's single Sounds switch was; Sound effects stay off.
UPDATE "users" SET "message_sounds" = "sounds" WHERE "message_sounds" IS DISTINCT FROM "sounds";
