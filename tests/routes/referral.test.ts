// Parrainage (GET /api/referral/[code], inscription avec « ref », prime au premier retrait validé du filleul) : lien public
// qui ne montre que le prénom du parrain, parrain retenu seulement s'il peut parrainer et n'a pas la même boîte mail, prime
// versée une seule fois, refusée (raison au journal) pour un compte de retrait commun, un filleul suspendu ou des clips
// validés à risque élevé.
import assert from "node:assert/strict";
import { test } from "node:test";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "../../lib/server/db";
import { rateLimitKey } from "../../lib/server/rate-limit";
import { mailboxKey } from "../../lib/server/rules";
import { admin, fails, liveCampaign, ok, signup, state, submitClip, txOf, verifiedClipper, type Actor } from "./actors";
import { client, withTestDb } from "./harness";

withTestDb("cb-routes-referral-");

type Tx = { type: string; amount: number; label: string };
type Note = { text: string };
const codeOf = async (c: Actor) => (await state(c)).referral.code as string;

/** Filleul inscrit avec le code, dont un clip relevé à `views` vues est validé, gains retirables et moyen de retrait enregistré. */
async function referee(team: Actor, campaignId: string, ref: string, { views = 40_000, account = "00799999000011112222" } = {}) {
  const c = await verifiedClipper(["TikTok"], { ref });
  const [id] = await submitClip(c, campaignId, ["TikTok"]);
  ok(await team("POST", `/api/clips/${id}/views`, { views, likes: Math.round(views / 20) }), "relevé");
  ok(await team("POST", `/api/clips/${id}/review`, { approve: true, confirmRisk: true }), "validation");
  const T = schema.transactions;
  await (await getDb()).update(T).set({ availableAt: new Date(Date.now() - 1_000) }).where(and(eq(T.userId, c.id), eq(T.type, "gain")));
  ok(await c("PATCH", "/api/me", { payoutMethod: "BaridiMob", payoutAccount: account }), "moyen de retrait");
  return c;
}

/** Retrait en cours du clipper payé par l'équipe (alertes de risque examinées). */
async function pay(team: Actor, c: Actor, amount: number) {
  const t = (await state(team)).transactions.find((x: { userId: string; type: string; status: string }) => x.userId === c.id && x.type === "retrait" && x.status === "En cours");
  ok(await team("POST", `/api/transactions/${t.id}/review`, { approve: true, expectedAmount: amount, confirmRisk: true }), "retrait payé");
}

/** Retrait demandé par le clipper puis payé par l'équipe. */
async function paidWithdrawal(team: Actor, c: Actor, amount: number) {
  ok(await c("POST", "/api/withdrawals", { amount }), "retrait demandé");
  await pay(team, c, amount);
}

const bonuses = async (c: Actor) => (await state(c)).transactions.filter((t: Tx) => t.type === "gain" && t.label.startsWith("Parrainage · ")) as Tx[];

test("lien de parrainage public : prénom du parrain seulement ; code inconnu, d'une agence ou d'un clipper suspendu refusé", async () => {
  const team = await admin(), sponsor = await signup("clipper"), agency = await signup("agence");
  const code = await codeOf(sponsor);
  assert.match(code, /^[A-Z0-9]{8}$/);
  const r = ok(await client()("GET", `/api/referral/${code.toLowerCase()}`), "lien de parrainage");
  assert.deepEqual(r.data, { code, firstName: "Clipper" });
  fails(await client()("GET", "/api/referral/INCONNU1"), 404, "Code de parrainage inconnu");
  fails(await client()("GET", "/api/referral/%3Cscript%3E"), 404, "Code de parrainage inconnu");
  assert.equal((await state(agency)).referral, undefined);
  ok(await team("PATCH", `/api/admin/users/${sponsor.id}`, { status: "Suspendu", reason: "Fraude aux vues" }), "parrain suspendu");
  fails(await client()("GET", `/api/referral/${code}`), 404, "Code de parrainage inconnu");
});

test("prime au parrain au premier retrait validé du filleul, une seule fois ; même boîte mail : code ignoré", async () => {
  const team = await admin(), agency = await signup("agence"), sponsor = await signup("clipper");
  const live = await liveCampaign(agency, team), code = await codeOf(sponsor);
  // Le parrain s'inscrit une seconde fois avec la même boîte mail (« +étiquette ») : pas son propre filleul. Une minute
  // plus tard (simulé) : un seul code email par minute et par boîte mail.
  await (await getDb()).delete(schema.rateLimits).where(eq(schema.rateLimits.key, rateLimitKey("codeResend", mailboxKey(sponsor.email))));
  await signup("clipper", { ref: code, email: sponsor.email.replace("@", "+bis@") });
  const child = await referee(team, live, code);
  let s = await state(sponsor);
  assert.deepEqual(s.referral.referees.map((r: object) => Object.keys(r).sort()), [["bonus", "firstWithdrawal", "joined", "name"]]);
  assert.deepEqual(s.referral.referees.map((r: { name: string; firstWithdrawal: boolean; bonus: number }) => [r.name, r.firstWithdrawal, r.bonus]), [[child.displayName, false, 0]]);
  assert.deepEqual(await bonuses(sponsor), []);

  await paidWithdrawal(team, child, 3_000);
  await paidWithdrawal(team, child, 2_000);
  s = await state(sponsor);
  const paid = await bonuses(sponsor);
  assert.deepEqual(paid.map((t) => [t.amount, t.label]), [[1_000, `Parrainage · premier retrait de ${child.displayName}`]]);
  assert.ok(s.notifications.some((n: Note) => n.text === `${child.displayName} a fait son premier retrait : +1 000 DA de parrainage`));
  assert.deepEqual(s.referral.stats, { referees: 1, firstWithdrawals: 1, bonus: 1_000 });
  assert.ok((await state(team)).activity.some((a: Note) => a.text === `Prime de parrainage de 1 000 DA versée à ${sponsor.displayName} (premier retrait de ${child.displayName}).`));
});

test("prime refusée, raison au journal : compte de retrait commun, clips à risque élevé, filleul suspendu ; refus définitif", async () => {
  const team = await admin(), agency = await signup("agence"), sponsor = await signup("clipper");
  const live = await liveCampaign(agency, team, { budget: 200_000 }), code = await codeOf(sponsor);
  ok(await sponsor("PATCH", "/api/me", { payoutMethod: "CCP", payoutAccount: "0021234567 clé 89" }), "compte du parrain");
  // Même compte écrit autrement (espaces, majuscules) ; vues suspectes (pic dès le premier relevé) ; compte suspendu.
  const sameAccount = await referee(team, live, code, { account: "0021234567CLÉ89" });
  const risky = await referee(team, live, code, { views: 300_000 });
  const suspended = await referee(team, live, code);
  for (const c of [sameAccount, risky, suspended]) ok(await c("POST", "/api/withdrawals", { amount: 3_000 }), "retrait demandé");
  ok(await team("PATCH", `/api/admin/users/${suspended.id}`, { status: "Suspendu", reason: "Fraude aux vues" }), "filleul suspendu");
  for (const c of [sameAccount, risky, suspended]) await pay(team, c, 3_000);
  const journal = (await state(team)).activity.map((a: Note) => a.text);
  for (const line of [
    `Prime de parrainage non versée : ${sameAccount.displayName} retire vers le même compte que son parrain ${sponsor.displayName}.`,
    `Prime de parrainage non versée : ${risky.displayName}, filleul de ${sponsor.displayName}, a des clips validés à risque élevé.`,
    `Prime de parrainage non versée : ${suspended.displayName}, filleul de ${sponsor.displayName}, est suspendu.`,
  ]) assert.ok(journal.includes(line), line);
  // Le filleul change ensuite de compte : seul le premier retrait validé compte, toujours aucune prime.
  ok(await sameAccount("PATCH", "/api/me", { payoutAccount: "00799999000033334444" }), "nouveau compte");
  await paidWithdrawal(team, sameAccount, 2_000);
  assert.deepEqual(await bonuses(sponsor), []);
  assert.equal((await txOf(team, sameAccount.id, "retrait")).status, "Validé");
});
