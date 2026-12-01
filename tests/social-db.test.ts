// Comptes sociaux des clippers côté serveur (lib/server/services/social.ts), sur une base PGlite neuve dans un dossier
// temporaire : mêmes cas que le test de la version autonome (tests/offline.test.ts, « comptes sociaux »), mêmes messages,
// même profil (users.handles), mêmes lignes d'activité. La vérification est simulée (tests, aucune clé de plateforme).
// Écrit avant la mise en commun de ces règles avec la version autonome (lib/server/rules.ts) : il garde le comportement.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "../lib/server/db";
import { ApiError } from "../lib/server/http";
import { PLATFORM_ENV } from "../lib/server/platforms";
import { addSocialAccount, removeSocialAccount, verifySocialAccount } from "../lib/server/services/social";
import { addSocialAccount as insertSocialAccount, addUser, setEnv, tempPglite } from "./fixtures";

after(tempPglite("clipboost-social-"));
for (const k of [...Object.values(PLATFORM_ENV).flat(), "DATABASE_URL", "VERCEL_ENV"]) delete process.env[k];
setEnv({ NODE_ENV: "test" });

const isApiError = (status: number, text: string) => (err: unknown) => err instanceof ApiError && err.status === status && err.message === text;
const S = schema.socialAccounts;

test("comptes sociaux : ajout, code gardé, un compte vérifié par clipper et par compte, vérification, retrait", async () => {
  const db = await getDb();
  const account = async (id: string) => (await db.select().from(S).where(eq(S.id, id)))[0];
  const handles = async (userId: string) => (await db.select().from(schema.users).where(eq(schema.users.id, userId)))[0].handles;
  const activity = async () => (await db.select().from(schema.activity).orderBy(desc(schema.activity.createdAt))).map((a) => `${a.icon} ${a.text}`);

  const amira = await addUser(db, "clipper", { name: "Amira Khelifi", handles: { instagram: "@amira.style" } });
  const lina = await addUser(db, "clipper", { name: "Lina Hamdi" });
  const pending = await insertSocialAccount(db, amira.id, "TikTok", "amira.style", { checkedAt: new Date(), externalId: "ancien" });
  await insertSocialAccount(db, amira.id, "Instagram", "amira.style", { status: "verified", verifiedAt: new Date() });

  // Ajout : identifiant ou adresse du profil ; un compte en attente change d'identifiant et garde son code.
  await assert.rejects(addSocialAccount(amira, { platform: "TikTok", handle: "amira style" }), isApiError(400, "Identifiant invalide : lettres, chiffres, points, tirets ou tirets bas (60 signes au plus)"));
  assert.deepEqual(await addSocialAccount(amira, { platform: "TikTok", handle: "https://www.tiktok.com/@Amira.Oran" }), { id: pending.id, code: pending.code });
  const renamed = await account(pending.id);
  assert.deepEqual([renamed.handle, renamed.status, renamed.checkedAt, renamed.externalId], ["amira.oran", "pending", null, null]);
  await assert.rejects(addSocialAccount(amira, { platform: "Instagram", handle: "amira2" }), isApiError(400, "Vous avez déjà un compte Instagram vérifié : retirez-le d'abord pour en changer"));

  // Vérification (simulée) : compte vérifié, « @compte » dans le profil, ligne d'activité pour l'équipe.
  assert.deepEqual(await verifySocialAccount(amira, pending.id), { simulated: true });
  await assert.rejects(verifySocialAccount(amira, pending.id), isApiError(400, "Ce compte est déjà vérifié"));
  const verified = await account(pending.id);
  assert.equal(verified.status, "verified");
  assert.ok(verified.verifiedAt && verified.checkedAt);
  assert.deepEqual(await handles(amira.id), { instagram: "@amira.style", tiktok: "@amira.oran" });
  assert.deepEqual(await activity(), ["🛡️ Amira Khelifi a vérifié son compte TikTok @amira.oran."]);

  // Un compte vérifié par un clipper ne peut pas l'être par un autre (à l'ajout comme à la vérification).
  await assert.rejects(addSocialAccount(lina, { platform: "Instagram", handle: "@amira.style" }), isApiError(400, "Ce compte est déjà vérifié par un autre clipper"));
  const linaFb = await addSocialAccount(lina, { platform: "Facebook", handle: "facebook.com/DzSketchs" });
  assert.match(linaFb.code, /^CB-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal((await account(linaFb.id)).handle, "dzsketchs");
  const amiraFb = await addSocialAccount(amira, { platform: "Facebook", handle: "dzsketchs" });
  assert.notEqual(amiraFb.code, linaFb.code);
  assert.deepEqual(await verifySocialAccount(amira, amiraFb.id), { simulated: true });
  await assert.rejects(verifySocialAccount(lina, linaFb.id), isApiError(400, "Ce compte est déjà vérifié par un autre clipper"));
  // Le compte d'un autre clipper reste introuvable (vérification, retrait).
  await assert.rejects(verifySocialAccount(lina, amiraFb.id), isApiError(404, "Compte introuvable"));
  await assert.rejects(removeSocialAccount(lina, amiraFb.id), isApiError(404, "Compte introuvable"));

  // Retrait d'un compte en attente : rien dans le profil ni dans l'activité.
  await removeSocialAccount(lina, linaFb.id);
  assert.equal(await account(linaFb.id), undefined);
  assert.deepEqual(await handles(lina.id), {});
  assert.equal((await activity()).length, 2);

  // Retrait d'un compte vérifié : son « @compte » quitte le profil, ligne d'activité.
  await removeSocialAccount(amira, pending.id);
  assert.equal(await account(pending.id), undefined);
  assert.deepEqual(await handles(amira.id), { instagram: "@amira.style", facebook: "@dzsketchs" });
  assert.deepEqual((await activity())[0], "🗑️ Amira Khelifi a retiré son compte TikTok @amira.oran.");

  // Profil qui ne montre plus ce compte (donnée ancienne) : le retrait ne touche pas au « @compte » affiché.
  await db.update(schema.users).set({ handles: { instagram: "@autre.compte", facebook: "@dzsketchs" } }).where(eq(schema.users.id, amira.id));
  const instagram = (await db.select().from(S).where(eq(S.platform, "Instagram")))[0];
  await removeSocialAccount(amira, instagram.id);
  assert.deepEqual(await handles(amira.id), { instagram: "@autre.compte", facebook: "@dzsketchs" });
  assert.deepEqual((await activity())[0], "🗑️ Amira Khelifi a retiré son compte Instagram @amira.style.");

  // Après le retrait, le compte peut être repris par un autre clipper.
  const linaIg = await addSocialAccount(lina, { platform: "Instagram", handle: "amira.style" });
  assert.deepEqual(await verifySocialAccount(lina, linaIg.id), { simulated: true });
  assert.deepEqual(await handles(lina.id), { instagram: "@amira.style" });
});
