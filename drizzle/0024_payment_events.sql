-- Événements de paiement reçus de Chargily (audit, M5) : chaque webhook est noté une fois (fournisseur et identifiant de
-- l'événement, uniques), avec le montant, la devise et le mode lus chez Chargily et la décision prise (validé, refusé, déjà
-- traité, ignoré). Un événement rejoué est reconnu et n'a aucun effet. Table nouvelle : aucune donnée existante ne change.
CREATE TABLE "payment_events" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"event_id" text NOT NULL,
	"type" text NOT NULL,
	"checkout_id" text,
	"transaction_id" text,
	"amount" integer,
	"currency" text,
	"livemode" boolean,
	"outcome" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payment_events" ADD CONSTRAINT "payment_events_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_events_event_idx" ON "payment_events" USING btree ("provider","event_id");--> statement-breakpoint
CREATE INDEX "payment_events_transaction_idx" ON "payment_events" USING btree ("transaction_id");