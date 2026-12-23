-- FLOW-1030: a lead keeps its service style until it has an event, which takes it.
ALTER TABLE "leads" ADD COLUMN "food_service_style" text DEFAULT '' NOT NULL;
