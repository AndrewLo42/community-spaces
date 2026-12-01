ALTER TABLE "events" ADD COLUMN "plan_day_start" integer DEFAULT 480 NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "plan_day_end" integer DEFAULT 1320 NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "plan_buffer" integer DEFAULT 15 NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "plan_protect_lunch" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD COLUMN "kind" text DEFAULT 'activity' NOT NULL;