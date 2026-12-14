// Modes simulés refusés hors développement et tests (lib/server/simulation.ts), sur une base PGlite neuve dans un dossier
// temporaire : vérification d'un compte social, relevé des vues (rien d'inventé, rien de payé) et paiement en ligne simulé
// d'une recharge, d'abord en production (NODE_ENV « production », puis absent comme dans une crontab), puis dans les tests,
// où la simulation reste permise. La base est ouverte en mode test (PGlite est refusé en production sans DATABASE_URL),
// puis gardée par getDb quand NODE_ENV change.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "../lib/server/db";
import { ApiError } from "../lib/server/http";
import { PLATFORM_ENV } from "../lib/server/platforms";
import { simulatePayment, startOnlineTopUp } from "../lib/server/services/payments";
import { verifySocialAccount } from "../lib/server/services/social";
import { manualViewsPlatforms, simulatedPlatforms, trackViews, unavailablePlatforms, unconfiguredPlatforms } from "../lib/server/services/tracking";
import { addCampaign, addPublication, addSocialAccount, addUser, setEnv, tempPglite } from "./fixtures";

after(tempPglite("clipboost-simulation-"));
for (const k of [...Object.values(PLATFORM_ENV).flat(), "CHARGILY_SECRET_KEY", "DATABASE_URL", "VERCEL_ENV"]) delete process.env[k];
setEnv({ NODE_ENV: "test" });

const isApiError = (status: number, text: string | RegExp) => (err: unknown) =>
  err instanceof ApiError && err.status === status && (typeof text === "string" ? err.message === text : text.test(err.message));

test("hors développement : vérification refusée (503), relevé sans vue inventée ni paiement, paiement simulé refusé", async () => {
  const db = await getDb();
  const clipper = await addUser(db, "clipper"), agency = await addUser(db, "agence", { credit: 0 });
  const tiktok = await addSocialAccount(db, clipper.id, "TikTok", "compte.test");
  const campaign = await addCampaign(db, { ownerId: agency.id });
  const pending = await addPublication(db, clipper.id, campaign.id, { platform: "TikTok" });
  const validated = await addPublication(db, clipper.id, campaign.id, { platform: "YouTube", url: "https://www.youtube.com/shorts/dQw4w9WgXcQ", status: "Validée", approvedAt: new Date(), views: 5_000, paid: 500 });

  for (const NODE_ENV of ["production", undefined]) {
    setEnv({ NODE_ENV });
    // TikTok n'a aucune API branchée (aucune clé à ajouter) : alerte à part dans la modération.
    assert.deepEqual([simulatedPlatforms(), unconfiguredPlatforms(), unavailablePlatforms(), manualViewsPlatforms()], [[], ["Instagram", "YouTube", "Facebook"], ["TikTok"], []]);

    // Vérification : erreur explicite, le compte reste en attente (tentative datée).
    await assert.rejects(verifySocialAccount(clipper, tiktok.id), isApiError(503, "Vérification TikTok impossible pour le moment : la connexion à cette plateforme n'est pas encore configurée. Votre compte reste en attente."));
    const [a] = await db.select().from(schema.socialAccounts).where(eq(schema.socialAccounts.id, tiktok.id));
    assert.deepEqual([a.status, a.verifiedAt], ["pending", null]);
    assert.ok(a.checkedAt);
    const [me] = await db.select().from(schema.users).where(eq(schema.users.id, clipper.id));
    assert.deepEqual(me.handles, {});

    // Relevé : clips comptés en erreur faute de clés, rien d'enregistré, rien de payé.
    const run = await trackViews("script");
    assert.deepEqual({ ...run, at: undefined, closedWeeks: undefined }, { by: "script", total: 2, updated: 0, simulated: 0, failed: 2, unconfigured: 2, deferred: 0, at: undefined, closedWeeks: undefined });
    const pubs = await db.select().from(schema.publications);
    assert.deepEqual(pubs.map((p) => [p.id, p.views, p.paid, p.checkedAt]).sort(), [[pending.id, 0, 0, null], [validated.id, 5_000, 500, null]].sort());
    assert.equal((await db.select().from(schema.viewSnapshots)).length, 0);
    assert.equal((await db.select().from(schema.transactions)).length, 0);

    // Paiement en ligne sans clé Chargily : refusé, aucune recharge créée ni créditée.
    await assert.rejects(startOnlineTopUp(agency, 10_000, "carte Edahabia", "https://clipboost.test"), isApiError(503, "Paiement en ligne non configuré"));
    assert.equal((await db.select().from(schema.transactions)).length, 0);
  }

  // Recharge « En cours » restée d'un mode simulé : son issue ne peut pas être choisie hors développement.
  setEnv({ NODE_ENV: "test" });
  const started = await startOnlineTopUp(agency, 10_000, "carte Edahabia", "https://clipboost.test");
  assert.equal(started.simulated, true);
  setEnv({ NODE_ENV: "production" });
  await assert.rejects(simulatePayment(agency, started.id, true), isApiError(503, "Paiement en ligne non configuré"));
  const [topUp] = await db.select().from(schema.transactions).where(eq(schema.transactions.id, started.id));
  assert.equal(topUp.status, "En cours");
  const [ag] = await db.select().from(schema.users).where(eq(schema.users.id, agency.id));
  assert.equal(ag.credit, 0);

  // Dans les tests, la simulation reste permise : compte vérifié sans lecture, vues simulées enregistrées.
  setEnv({ NODE_ENV: "test" });
  assert.deepEqual([simulatedPlatforms(), unconfiguredPlatforms(), unavailablePlatforms(), manualViewsPlatforms()], [["TikTok", "Instagram", "YouTube", "Facebook"], [], [], []]);
  assert.deepEqual(await verifySocialAccount(clipper, tiktok.id), { simulated: true });
  const run = await trackViews("script");
  assert.deepEqual([run.updated, run.simulated, run.failed, run.unconfigured], [2, 2, 0, 0]);
  const [p] = await db.select().from(schema.publications).where(eq(schema.publications.id, pending.id));
  assert.ok(p.views > 0 && p.checkedAt);
});

test("Facebook avec sa clé : clips non relevés (pas d'API des vues), sans appel ni erreur suivie, alerte de la modération", async () => {
  const db = await getDb();
  const clipper = await addUser(db, "clipper"), agency = await addUser(db, "agence", { credit: 0 });
  const campaign = await addCampaign(db, { ownerId: agency.id });
  const clip = await addPublication(db, clipper.id, campaign.id, { platform: "Facebook", url: "https://www.facebook.com/dzsketchs/videos/1234567890123/", status: "Validée", approvedAt: new Date(), views: 5_000, paid: 500 });
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => { calls++; return new Response("{}", { status: 500 }); }) as typeof fetch;
  try {
    // En production comme dans les tests : avec sa clé, Facebook n'est ni simulé ni « sans clés », mais relevé à la main.
    for (const NODE_ENV of ["production", "test"]) {
      setEnv({ NODE_ENV, FACEBOOK_ACCESS_TOKEN: "jeton-facebook" });
      assert.deepEqual([simulatedPlatforms().includes("Facebook"), unconfiguredPlatforms().includes("Facebook"), manualViewsPlatforms()], [false, false, ["Facebook"]]);
      const run = await trackViews("script");
      assert.ok(run.unconfigured >= 1 && run.failed >= run.unconfigured, JSON.stringify(run));
      const [p] = await db.select().from(schema.publications).where(eq(schema.publications.id, clip.id));
      assert.deepEqual([p.views, p.paid, p.checkedAt], [5_000, 500, null]);
    }
  } finally {
    globalThis.fetch = realFetch;
    setEnv({ NODE_ENV: "test", FACEBOOK_ACCESS_TOKEN: undefined });
  }
  assert.equal(calls, 0);
  assert.equal((await db.select().from(schema.viewSnapshots).where(eq(schema.viewSnapshots.publicationId, clip.id))).length, 0);
  assert.equal((await db.select().from(schema.serverErrors)).length, 0);
});
