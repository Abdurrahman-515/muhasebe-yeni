CREATE TABLE "cheque_movements" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "cheque_movements_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"cheque_id" integer NOT NULL,
	"date" date NOT NULL,
	"action" varchar(20) NOT NULL,
	"status" varchar(20) NOT NULL,
	"account_id" integer,
	"cash_account_id" integer,
	"description" text DEFAULT '' NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cheques" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "cheques_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"type" varchar(10) NOT NULL,
	"direction" varchar(1) NOT NULL,
	"status" varchar(20) NOT NULL,
	"number" text DEFAULT '' NOT NULL,
	"account_id" integer NOT NULL,
	"bank_name" text DEFAULT '' NOT NULL,
	"drawer" text DEFAULT '' NOT NULL,
	"date" date NOT NULL,
	"due_date" date NOT NULL,
	"amount" numeric(19, 2) NOT NULL,
	"currency_code" varchar(3) NOT NULL,
	"exchange_rate" numeric(19, 6) NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cheques_direction_check" CHECK ("cheques"."direction" IN ('A', 'V')),
	CONSTRAINT "cheques_amount_check" CHECK ("cheques"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "account_transactions" ADD COLUMN "cheque_movement_id" integer;--> statement-breakpoint
ALTER TABLE "cash_transactions" ADD COLUMN "cheque_movement_id" integer;--> statement-breakpoint
ALTER TABLE "cheque_movements" ADD CONSTRAINT "cheque_movements_cheque_id_cheques_id_fk" FOREIGN KEY ("cheque_id") REFERENCES "public"."cheques"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cheque_movements" ADD CONSTRAINT "cheque_movements_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cheque_movements" ADD CONSTRAINT "cheque_movements_cash_account_id_cash_accounts_id_fk" FOREIGN KEY ("cash_account_id") REFERENCES "public"."cash_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cheque_movements" ADD CONSTRAINT "cheque_movements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_currency_code_currencies_code_fk" FOREIGN KEY ("currency_code") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cheque_movements_cheque_id_index" ON "cheque_movements" USING btree ("cheque_id");--> statement-breakpoint
CREATE INDEX "cheques_direction_status_due_date_index" ON "cheques" USING btree ("direction","status","due_date");--> statement-breakpoint
CREATE INDEX "cheques_account_id_index" ON "cheques" USING btree ("account_id");--> statement-breakpoint
ALTER TABLE "account_transactions" ADD CONSTRAINT "account_transactions_cheque_movement_id_cheque_movements_id_fk" FOREIGN KEY ("cheque_movement_id") REFERENCES "public"."cheque_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_transactions" ADD CONSTRAINT "cash_transactions_cheque_movement_id_cheque_movements_id_fk" FOREIGN KEY ("cheque_movement_id") REFERENCES "public"."cheque_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_transactions_cheque_movement_id_index" ON "account_transactions" USING btree ("cheque_movement_id");--> statement-breakpoint
CREATE INDEX "cash_transactions_cheque_movement_id_index" ON "cash_transactions" USING btree ("cheque_movement_id");