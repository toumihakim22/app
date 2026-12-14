// Conditions d'utilisation et âge minimum (mission globale, phase 3 F) : chaque clipper et chaque agence accepte la version
// en vigueur des textes (CONSENT_VERSION) et atteste avoir l'âge minimum (réglage minAge). Chaque acceptation est gardée
// (table consents) avec la version des textes, l'âge attesté, sa date, sa façon (inscription ou écran des conditions) et la
// langue de l'interface. Sans acceptation valable, rien n'est permis (403 avec l'en-tête X-Consent-Required) sauf l'état
// de l'application, l'acceptation elle-même et la déconnexion. L'équipe n'accepte rien ici.
import assert from "node:assert/strict";
import { test } from "node:test";
import { and, desc, eq } from "drizzle-orm";
import { getDb, schema } from "../../lib/server/db";
import { newId } from "../../lib/server/ids";
import { CONSENT_HEADER, CONSENT_REQUIRED, CONSENT_VERSION } from "../../lib/server/legal";
import { hashPassword } from "../../lib/server/password";
import { oauthSignIn } from "../../lib/server/services/accounts";
import { admin, fails, ok, PASSWORD, signup, state } from "./actors";
import { client, withTestDb, type ApiResult, type Client } from "./harness";
import { requestJar } from "./next-headers";

withTestDb("cb-routes-consent-");

let n = 0;
const ip = () => `198.51.100.${200 + (++n % 50)}`;
const email = (what: string) => `${what}-${++n}-${newId().slice(0, 6)}@test.dz`;
const consentsOf = async (userId: string) => {
  const C = schema.consents;
  return (await getDb()).select().from(C).where(eq(C.userId, userId)).orderBy(desc(C.acceptedAt), desc(C.id));
};
/** Action refusée faute d'acceptation valable : 403, message et en-tête avec la version en vigueur. */
const needsConsent = (r: ApiResult, what: string) => {
  fails(r, 403, CONSENT_REQUIRED);
  assert.equal(r.headers.get(CONSENT_HEADER), CONSENT_VERSION, what);
};
const ACCEPT = { terms: true, adult: true };

/** Compte créé sans passer par l'inscription par email (compte plus ancien que les acceptations), puis connecté. */
async function olderAccount(role: "clipper" | "agence" = "clipper") {
  const mail = email("ancien"), id = newId();
  await (await getDb()).insert(schema.users).values({ id, role, email: mail, name: "Ancien compte", passwordHash: await hashPassword(PASSWORD) });
  const c = client({ ip: ip() });
  ok(await c("POST", "/api/auth/login", { email: mail, password: PASSWORD }), "connexion");
  return Object.assign(c, { id });
}

test("inscription par email : conditions et âge obligatoires, acceptation enregistrée à la création du compte", async () => {
  const c = client({ ip: ip() }), mail = email("inscription");
  const body = { role: "agence", name: "Agence Atlas", contact: "Samir", email: mail, country: "Algérie", password: PASSWORD, locale: "en" };
  fails(await c("POST", "/api/auth/signup", { ...body, terms: true }), 400, "Confirmez avoir l'âge minimum requis");
  fails(await c("POST", "/api/auth/signup", { ...body, terms: true, adult: false }), 400, "Confirmez avoir l'âge minimum requis");
  fails(await c("POST", "/api/auth/signup", { ...body, adult: true }), 400, "Vous devez accepter les conditions d'utilisation");
  const before = Date.now();
  const { devCode } = ok(await c("POST", "/api/auth/signup", { ...body, ...ACCEPT }), "demande d'inscription").data;
  ok(await c("POST", "/api/auth/verify", { email: mail, code: devCode }), "code email");

  const me = (await state(c)).me;
  const [row, ...rest] = await consentsOf(me.id);
  assert.deepEqual(rest, [], "une seule acceptation");
  assert.deepEqual({ version: row.version, minAge: row.minAge, method: row.method, locale: row.locale }, { version: CONSENT_VERSION, minAge: 18, method: "inscription", locale: "en" });
  // Date de la demande (cases cochées), avant la création du compte.
  assert.ok(row.acceptedAt.getTime() >= before - 1000 && row.acceptedAt.getTime() <= Date.now(), "date de l'acceptation");
  assert.deepEqual(me.consent, { required: false, version: CONSENT_VERSION, minAge: 18, acceptedAt: row.acceptedAt.toISOString() });
  ok(await c("PATCH", "/api/me", { name: "Agence Atlas DZ" }), "action permise");
});

test("demande d'inscription faite sous d'autres textes, ou avant l'enregistrement des acceptations : conditions redemandées", async () => {
  const db = await getDb(), E = schema.emailCodes;
  for (const [label, change] of [
    ["textes d'une version précédente", (p: Record<string, unknown>) => ({ ...p, consent: { ...(p.consent as object), version: "2000-01-01" } })],
    ["demande sans acceptation enregistrée", (p: Record<string, unknown>) => ({ ...p, consent: undefined })],
  ] as const) {
    const c = client({ ip: ip() }), mail = email("attente");
    const { devCode } = ok(await c("POST", "/api/auth/signup", { role: "clipper", name: "Lina B", email: mail, country: "Algérie", password: PASSWORD, ...ACCEPT }), label).data;
    const [code] = await db.select().from(E).where(and(eq(E.email, mail), eq(E.purpose, "signup")));
    await db.update(E).set({ payload: change(code.payload as Record<string, unknown>) as typeof code.payload }).where(and(eq(E.email, mail), eq(E.purpose, "signup")));
    ok(await c("POST", "/api/auth/verify", { email: mail, code: devCode }), `${label} : compte créé`);
    const me = (await state(c)).me;
    assert.equal(me.consent.required, true, label);
    assert.deepEqual((await consentsOf(me.id)).map((r) => r.version), label === "demande sans acceptation enregistrée" ? [] : ["2000-01-01"], label);
    needsConsent(await c("PATCH", "/api/me", { name: "Lina" }), label);
  }
});

test("compte sans acceptation (Google, Apple, Discord, ou plus ancien) : rien n'est permis avant l'écran des conditions", async () => {
  // Compte créé avec Google : la connexion du fournisseur crée le compte sans case à cocher.
  const google = client({ ip: ip() });
  const created = await requestJar.run(google.jar, () => oauthSignIn({ provider: "google", subject: `g-${newId()}`, email: email("google"), name: "Yanis Google" }, "signup", "clipper"));
  const older = await olderAccount("agence");
  for (const [who, c, id] of [["compte Google", google, created.id], ["compte plus ancien", older, older.id]] as [string, Client, string][]) {
    const s = await state(c);
    assert.deepEqual(s.me.consent, { required: true, version: CONSENT_VERSION, minAge: 18, acceptedAt: null }, who);
    needsConsent(await c("PATCH", "/api/me", { name: "Autre nom" }), who);
    needsConsent(await c("POST", "/api/notifications/read", {}), who);
    fails(await c("POST", "/api/me/consent", {}), 400);
    fails(await c("POST", "/api/me/consent", { terms: true }), 400, "Confirmez avoir l'âge minimum requis");
    fails(await c("POST", "/api/me/consent", { adult: true }), 400, "Vous devez accepter les conditions d'utilisation");
    assert.deepEqual(await consentsOf(id), [], `${who} : rien d'enregistré`);
  }

  const before = Date.now();
  const r = ok(await google("POST", "/api/me/consent", { ...ACCEPT, locale: "ar" }), "conditions acceptées");
  const [row] = await consentsOf(created.id);
  assert.deepEqual({ version: row.version, minAge: row.minAge, method: row.method, locale: row.locale }, { version: CONSENT_VERSION, minAge: 18, method: "ecran", locale: "ar" });
  assert.ok(row.acceptedAt.getTime() >= before - 1000, "date de l'acceptation");
  assert.deepEqual(r.data.consent, { required: false, version: CONSENT_VERSION, minAge: 18, acceptedAt: row.acceptedAt.toISOString() });
  assert.equal((await state(google)).me.consent.required, false);
  ok(await google("PATCH", "/api/me", { name: "Yanis" }), "action permise après l'acceptation");

  // Refuser : la déconnexion reste possible.
  ok(await older("POST", "/api/auth/logout"), "déconnexion");
  assert.equal((await older("GET", "/api/state")).data.user, null);
});

test("âge minimum relevé ou textes changés : chacun accepte de nouveau ; bornes de l'âge minimum ; l'équipe n'accepte rien", async () => {
  const team = await admin(), clipper = await signup("clipper");
  const first = (await consentsOf(clipper.id))[0];

  // L'équipe : ni écran des conditions ni refus ; l'acceptation ne la concerne pas.
  assert.equal((await state(team)).me.consent, undefined);
  fails(await team("POST", "/api/me/consent", ACCEPT), 403, "Accès refusé");

  fails(await team("PATCH", "/api/admin/settings", { minAge: 15 }), 400, "Âge minimum : de 16 à 21 ans");
  fails(await team("PATCH", "/api/admin/settings", { minAge: 22 }), 400, "Âge minimum : de 16 à 21 ans");
  fails(await team("PATCH", "/api/admin/settings", { minAge: 18.5 }), 400, "Âge minimum invalide");
  ok(await team("PATCH", "/api/admin/settings", { minAge: 21 }), "âge minimum relevé");
  // Inscrit à 18 ans : l'attestation est redemandée avec le nouvel âge.
  needsConsent(await clipper("PATCH", "/api/me", { name: "Autre nom" }), "âge relevé");
  const s = await state(clipper);
  assert.deepEqual(s.me.consent, { required: true, version: CONSENT_VERSION, minAge: 21, acceptedAt: first.acceptedAt.toISOString() });
  assert.equal(s.settings.minAge, 21);
  assert.equal((await client({ ip: ip() })("GET", "/api/state")).data.public.settings.minAge, 21, "écran d'inscription : âge affiché");
  ok(await clipper("POST", "/api/me/consent", ACCEPT), "nouvel âge attesté");
  assert.deepEqual((await consentsOf(clipper.id)).map((r) => [r.method, r.minAge]), [["ecran", 21], ["inscription", 18]]);

  // Âge minimum abaissé : l'attestation de 21 ans vaut toujours.
  ok(await team("PATCH", "/api/admin/settings", { minAge: 18 }), "âge minimum abaissé");
  ok(await clipper("PATCH", "/api/me", { name: "Clipper fidèle" }), "action permise");

  // Textes changés : une acceptation donnée sous une autre version ne vaut plus (comme si CONSENT_VERSION avait changé).
  const C = schema.consents;
  await (await getDb()).update(C).set({ version: "2000-01-01" }).where(eq(C.userId, clipper.id));
  needsConsent(await clipper("PATCH", "/api/me", { name: "Autre nom" }), "textes changés");
  ok(await clipper("POST", "/api/me/consent", ACCEPT), "nouveaux textes acceptés");
  ok(await clipper("PATCH", "/api/me", { name: "Clipper fidèle" }), "action permise");

  // Journal d'audit : l'âge minimum changé est inscrit avec les autres réglages.
  const audit = ok(await team("GET", "/api/admin/audit?group=site"), "journal").data.items as { action: string; details: { changes?: Record<string, { before: unknown; after: unknown }> } }[];
  assert.ok(audit.some((x) => x.action === "reglages.modifies" && x.details.changes?.minAge?.after === 21), "âge relevé inscrit au journal");
});
