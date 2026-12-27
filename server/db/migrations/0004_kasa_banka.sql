CREATE TABLE "cash_accounts" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "cash_accounts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"type" varchar(10) NOT NULL,
	"currency_code" varchar(3) NOT NULL,
	"bank_name" text DEFAULT '' NOT NULL,
	"iban" varchar(34) DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_accounts_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "cash_transactions" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "cash_transactions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"cash_account_id" integer NOT NULL,
	"date" date NOT NULL,
	"kind" varchar(20) NOT NULL,
	"direction" varchar(1) NOT NULL,
	"amount" numeric(19, 2) NOT NULL,
	"exchange_rate" numeric(19, 6) NOT NULL,
	"base_amount" numeric(19, 2) NOT NULL,
	"account_id" integer,
	"category" text DEFAULT '' NOT NULL,
	"transfer_id" uuid,
	"document_no" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_transactions_direction_check" CHECK ("cash_transactions"."direction" IN ('G', 'C')),
	CONSTRAINT "cash_transactions_amount_check" CHECK ("cash_transactions"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "account_transactions" ADD COLUMN "cash_transaction_id" integer;--> statement-breakpoint
ALTER TABLE "cash_accounts" ADD CONSTRAINT "cash_accounts_currency_code_currencies_code_fk" FOREIGN KEY ("currency_code") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_transactions" ADD CONSTRAINT "cash_transactions_cash_account_id_cash_accounts_id_fk" FOREIGN KEY ("cash_account_id") REFERENCES "public"."cash_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_transactions" ADD CONSTRAINT "cash_transactions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_transactions" ADD CONSTRAINT "cash_transactions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cash_transactions_cash_account_id_date_index" ON "cash_transactions" USING btree ("cash_account_id","date");--> statement-breakpoint
CREATE INDEX "cash_transactions_date_index" ON "cash_transactions" USING btree ("date");--> statement-breakpoint
CREATE INDEX "cash_transactions_account_id_index" ON "cash_transactions" USING btree ("account_id");--> statement-breakpoint
ALTER TABLE "account_transactions" ADD CONSTRAINT "account_transactions_cash_transaction_id_cash_transactions_id_fk" FOREIGN KEY ("cash_transaction_id") REFERENCES "public"."cash_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_transactions_cash_transaction_id_index" ON "account_transactions" USING btree ("cash_transaction_id");