-- Registre des mouvements d'argent (lib/server/ledger.ts) : une ligne par mouvement d'un compte à un autre (recharge,
-- financement d'une campagne, gain, commission, retrait…), écrite avec chaque changement de solde. Les mouvements
-- antérieurs à cette migration sont repris une seule fois après elle, par openLedgerOnce (lib/server/services/ledger.ts,
-- appelée avec les migrations) : recharges, gains et retraits validés, réserves des campagnes, et pour chaque agence
-- l'écart éventuel entre son crédit enregistré et ces mouvements (écriture « ouverture », visible dans le registre).
CREATE TABLE "ledger_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"from_account" text NOT NULL,
	"to_account" text NOT NULL,
	"amount" integer NOT NULL,
	"user_id" text,
	"campaign_id" text,
	"transaction_id" text,
	"actor_id" text,
	"note" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_entries_amount_positive" CHECK ("ledger_entries"."amount" > 0)
);
--> statement-breakpoint
CREATE INDEX "ledger_entries_occurred_idx" ON "ledger_entries" USING btree ("occurred_at");--> statement-breakpoint
CREATE INDEX "ledger_entries_from_idx" ON "ledger_entries" USING btree ("from_account");--> statement-breakpoint
CREATE INDEX "ledger_entries_to_idx" ON "ledger_entries" USING btree ("to_account");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_entries_transaction_kind_idx" ON "ledger_entries" USING btree ("transaction_id","kind") WHERE "ledger_entries"."transaction_id" is not null;