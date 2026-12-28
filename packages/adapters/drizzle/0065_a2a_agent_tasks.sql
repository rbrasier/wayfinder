CREATE TABLE "admin_agents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"label" text NOT NULL,
	"card_url" text NOT NULL,
	"description" text,
	"classification" text DEFAULT 'external' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"request_timeout_ms" integer DEFAULT 30000 NOT NULL,
	"credential_ciphertext" text,
	"custom_headers_ciphertext" text,
	"oauth_token_url" text,
	"oauth_client_id" text,
	"oauth_scope" text,
	"oauth_audience" text,
	"oauth_client_auth_method" text,
	"oauth_client_secret_ciphertext" text,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_agent_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"flow_id" uuid NOT NULL,
	"node_id" uuid NOT NULL,
	"agent_id" uuid,
	"agent_name" text NOT NULL,
	"agent_classification" text NOT NULL,
	"attempt" integer NOT NULL,
	"correlation_id" text NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"request" jsonb NOT NULL,
	"outbound_message_id" text,
	"remote_task_id" text,
	"remote_context_id" text,
	"exchange" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"draft_result" jsonb,
	"failure_reason" text,
	"actor_id" uuid,
	"awaiting_user_id" uuid,
	"deadline_at" timestamp with time zone NOT NULL,
	"waiting_since" timestamp with time zone,
	"last_polled_at" timestamp with time zone,
	"claimed_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_agent_tasks_session_node_attempt_unique" UNIQUE("session_id","node_id","attempt")
);
--> statement-breakpoint
ALTER TABLE "admin_agents" ADD CONSTRAINT "admin_agents_created_by_user_id_core_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."core_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_agent_tasks" ADD CONSTRAINT "job_agent_tasks_session_id_app_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."app_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_agent_tasks" ADD CONSTRAINT "job_agent_tasks_agent_id_admin_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."admin_agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_agent_tasks" ADD CONSTRAINT "job_agent_tasks_actor_id_core_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."core_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_agent_tasks" ADD CONSTRAINT "job_agent_tasks_awaiting_user_id_core_users_id_fk" FOREIGN KEY ("awaiting_user_id") REFERENCES "public"."core_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_agent_tasks_state_last_polled_at_idx" ON "job_agent_tasks" USING btree ("state","last_polled_at");