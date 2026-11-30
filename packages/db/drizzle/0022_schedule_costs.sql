ALTER TYPE "public"."notification_type" ADD VALUE 'schedule_changed';--> statement-breakpoint
ALTER TABLE "schedule_items" ADD COLUMN "cost_cents" integer;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD COLUMN "currency" text DEFAULT 'USD' NOT NULL;