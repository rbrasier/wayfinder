-- data-impact: preserved — marks documents left pending by a lost background generation as failed so they offer Regenerate; no rows are removed
CREATE TABLE "job_document_generations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"completed_node_id" uuid NOT NULL,
	"new_node_id" uuid,
	"actor_id" uuid NOT NULL,
	"actor_is_admin" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"stage" text DEFAULT 'document' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"claimed_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_document_generations_message_id_unique" UNIQUE("message_id")
);
--> statement-breakpoint
ALTER TABLE "job_document_generations" ADD CONSTRAINT "job_document_generations_session_id_app_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."app_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_document_generations" ADD CONSTRAINT "job_document_generations_message_id_app_session_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."app_session_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_document_generations" ADD CONSTRAINT "job_document_generations_actor_id_core_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."core_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_document_generations_status_created_at_idx" ON "job_document_generations" USING btree ("status","created_at");--> statement-breakpoint
-- Before this release a document generated after Proceed lived only in the web
-- process's memory, so one still pending here was lost to a restart and nothing
-- will ever settle it. Failed offers the existing Regenerate action.
UPDATE "app_session_messages" SET "document_status" = 'failed' WHERE "document_status" = 'pending';
