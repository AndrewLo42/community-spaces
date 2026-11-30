ALTER TABLE "schedule_items" ADD COLUMN "until_day" text;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD COLUMN "duration_minutes" integer;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD COLUMN "time_of_day" text DEFAULT 'any' NOT NULL;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD COLUMN "hours" jsonb;