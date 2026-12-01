CREATE TYPE "public"."schedule_item_status" AS ENUM('suggested', 'scheduled', 'declined');--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'schedule_suggestion';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'schedule_added';--> statement-breakpoint
CREATE TABLE "schedule_votes" (
	"item_id" text NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schedule_votes_item_id_user_id_pk" PRIMARY KEY("item_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "schedule_items" ALTER COLUMN "starts_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD COLUMN "status" "schedule_item_status" DEFAULT 'scheduled' NOT NULL;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD COLUMN "day" text;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD COLUMN "vote_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "schedule_votes" ADD CONSTRAINT "schedule_votes_item_id_schedule_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."schedule_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_votes" ADD CONSTRAINT "schedule_votes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;