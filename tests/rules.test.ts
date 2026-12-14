import assert from "node:assert/strict";
import { test } from "node:test";
import {
  viewRates, belowMin, CAP_SCOPES, isTeamCampaign, messageExcerpt, messageThreads, replyText, bioHasCode, clipRisk, commissionOn, dailyGains, endRefund, feeExceedsAmount, fraudRisk, fundingCost, handleInUrl, instantFee, instantFeeTooHighText, normalizeHandle, payoutDelta, payoutFor, platformAccounting, RISK_LOW_LIKES, RISK_NEW_ACCOUNT,
  RISK_SPIKE, RISK_WINDOW_DAYS, riskLevel, sentence, simulatedFirstViews, simulatedHistory, simulatedProfile, simulatedStats, socialCode, socialLinkError, topUpCost, utcDay, validateCampaignNumbers, viewsFor, viewsTrackedText,
  acceptedReferrer, mailboxKey, normalizeReferralCode, payoutKey, referralCode, referralDecision, referralFirstName, referralLabel, referralNotice, referralRefusedText,
  firstViewsOf, keepsWeekReading, prizeLabel, prizeNotice, rankText, weekBounds, weekClosedText, weekGains, weekKey, weeklyRanking, weekNumber, weeksToClose, weekStart,
  algiersDateTime, ownershipConfirmedNote, ownershipConfirmedText, ownershipDecision, ownershipPayable, payableOwnerships, OWNERSHIP_LEGACY_NOTE, OWNERSHIP_UNCONFIRMED,
  amountChangedText, fundingChangedText, hasWithdrawalRisk, isHighRisk, riskAcceptedText, withdrawalRiskAcceptedText, withdrawalRiskDetail, withdrawalRisks,
  handleKey, handlesAfterRemove, handlesAfterVerify, socialRemovedText, socialVerifiedExistsText, socialVerifiedText, strongEnough,
} from "../lib/server/rules";
import { BRAND_NAME } from "../lib/brand";

const derby = { rate: 150, minPayout: 300, maxPayout: 30000 };

test("un clip sous le seuil ne rapporte rien", () => {
  assert.equal(belowMin(1999, derby), true);
  assert.equal(payoutFor(1999, derby), 0);
  assert.equal(payoutFor(2000, derby), 300);
});

test("les gains s'arrêtent au plafond", () => {
  assert.equal(payoutFor(48200, derby), 7230);
  assert.equal(payoutFor(5_000_000, derby), 30000);
});

test("vues nécessaires pour un montant", () => {
  assert.equal(viewsFor(300, 150), 2000);
  assert.equal(viewsFor(30000, 150), 200000);
});

test("la commission s'ajoute au budget", () => {
  assert.equal(fundingCost(200000, 15), 230000);
  assert.equal(fundingCost(0, 15), 0);
});

test("frais du retrait instantané avec minimum", () => {
  assert.equal(instantFee(2000, 2, 100), 100);
  assert.equal(instantFee(20000, 2, 100), 400);
  // Frais qui atteignent le montant demandé : retrait refusé (rien ne serait versé) ; 1 DA de plus que les frais suffit.
  assert.deepEqual([[100, 100], [99, 100], [101, 100], [2000, 0]].map(([amount, fee]) => feeExceedsAmount(amount, fee)), [true, true, false, false]);
  assert.equal(instantFeeTooHighText(80, instantFee(80, 2, 100)), "Les frais du retrait instantané (100 DA) atteignent le montant demandé (80 DA) : demandez davantage, ou un retrait standard, sans frais");
  // Le pourcentage seul (20 % au plus) n'atteint jamais le montant : seul le minimum le peut.
  for (const amount of [1, 2, 3, 10, 999, 1_000_000]) assert.ok(!feeExceedsAmount(amount, instantFee(amount, 20, 0)), String(amount));
});

test("commission : ajouts de budget calculés sur le budget total, remboursement borné à ce qui a été prélevé", () => {
  // Commission de 15 % arrondie au dinar : 3 DA → 0,45 DA → 0 ; 50 003 DA → 7 500,45 → 7 500.
  assert.deepEqual([commissionOn(3, 15), commissionOn(4, 15), commissionOn(50_003, 15)], [0, 1, 7500]);
  // Ajouts de budget : 1 000 ajouts de 3 DA coûtent autant qu'un ajout de 3 000 DA (commission sur le budget total).
  let budget = 50_003, paid = 0;
  for (let i = 0; i < 1000; i++) { paid += topUpCost(budget, 3, 15); budget += 3; }
  assert.deepEqual([budget, paid, topUpCost(50_003, 3000, 15)], [53_003, 3450, 3450]);
  assert.equal(fundingCost(50_003, 15) + paid, fundingCost(53_003, 15));
  assert.equal(topUpCost(1000, 0, 15), 0);
  // Fin de campagne : rien de consommé, tout ce qui a été prélevé revient ; rien de plus.
  const funded = (b: number) => ({ budget: b, reserved: fundingCost(b, 15), commissionRate: 15 });
  assert.equal(endRefund({ ...funded(53_003), spent: 0 }), 60_953);
  // Une partie consommée : l'agence paie le budget consommé et sa commission, le reste revient.
  const c = { ...funded(100_000), spent: 33_333 };
  assert.deepEqual([endRefund(c), c.reserved - endRefund(c)], [76_667, 33_333 + commissionOn(33_333, 15)]);
  assert.equal(endRefund({ ...funded(100_000), spent: 100_000 }), 0);
  // Ancienne campagne dont les petits ajouts n'ont pas payé de commission (7 500 DA prélevés au lieu de 7 950) : rendue
  // sans la commission jamais payée (avant : 60 953 DA rendus pour 60 503 prélevés, +450 DA pour l'agence).
  assert.equal(endRefund({ budget: 53_003, reserved: 60_503, commissionRate: 15, spent: 0 }), 60_503);
  assert.equal(endRefund({ budget: 53_003, reserved: 60_503, commissionRate: 15, spent: 50_000 }), 3003);
  // Jamais plus que ce qui reste réservé, jamais négatif (données incohérentes).
  assert.equal(endRefund({ budget: 10_000, reserved: 5000, commissionRate: 15, spent: 2000 }), 3000);
  assert.equal(endRefund({ budget: 10_000, reserved: 1000, commissionRate: 15, spent: 2000 }), 0);
  // Campagne de LOOP (sans commission ni crédit réservé) : rien à rendre.
  assert.equal(endRefund({ budget: 10_000, reserved: 0, commissionRate: 0, spent: 0 }), 0);
});

test("comptabilité de la plateforme : commissions des campagnes d'agences, coûts payés par la plateforme, solde", () => {
  const campaigns = [
    // Campagnes d'agences : commission de 15 % sur le budget consommé (33 333 DA → 5 000 DA ; rien consommé → 0).
    { team: false, spent: 33_333, commissionRate: 15 }, { team: false, spent: 0, commissionRate: 15 },
    // Campagnes de l'équipe : aucune commission, tout ce qui est versé aux clippers est un coût.
    { team: true, spent: 12_000, commissionRate: 0 }, { team: true, spent: 0, commissionRate: 0 },
  ];
  assert.deepEqual(platformAccounting(campaigns, { amount: 8000, count: 2 }, { amount: 500, count: 1 }), {
    commissions: 5000, prizes: { amount: 8000, count: 2 }, referrals: { amount: 500, count: 1 }, internal: { amount: 12_000, count: 2 }, costs: 20_500, balance: -15_500,
  });
  // Aucune campagne, aucune prime : tout à 0.
  const none = { amount: 0, count: 0 };
  assert.deepEqual(platformAccounting([], none, none), { commissions: 0, prizes: none, referrals: none, internal: none, costs: 0, balance: 0 });
});

test("les vues supplémentaires sont payées sans dépasser le budget", () => {
  const c = { ...derby, budget: 10000, spent: 9000 };
  assert.equal(payoutDelta(48200, c, 7230, 7230), 0);
  assert.equal(payoutDelta(60000, { ...c, spent: 0 }, 7230, 7230), 1770);
  assert.equal(payoutDelta(200000, c, 7230, 7230), 1000);
});

test("plafond par clip : partagé par les liens d'un même envoi (toutes plateformes confondues)", () => {
  // Tarif 150 DA, seuil 300 DA, plafond 3 000 DA (atteint à 20 000 vues) ; budget large.
  const c = { ...derby, maxPayout: 3000, budget: 1_000_000, spent: 0 };
  // Lien seul : jusqu'au plafond, comme avant.
  assert.equal(payoutDelta(30000, c, 0, 0), 3000);
  // Deuxième lien du même envoi alors que le premier a reçu 2 000 DA : 1 000 DA au plus, quelles que soient ses vues.
  assert.equal(payoutDelta(10000, c, 0, 2000), 1000);
  assert.equal(payoutDelta(4000, c, 0, 2000), 600);
  // Plafond du clip atteint par les autres liens : plus rien, même pour des vues supplémentaires.
  assert.equal(payoutDelta(30000, c, 0, 3000), 0);
  assert.equal(payoutDelta(30000, c, 1000, 3000), 0);
  // Lien déjà payé 1 000 DA, autres liens 1 500 DA : 500 DA de marge pour tout le clip.
  assert.equal(payoutDelta(20000, c, 1000, 2500), 500);
  // Ancien lot qui avait déjà dépassé le plafond (règle par lien d'avant) : rien n'est repris, rien n'est ajouté.
  assert.equal(payoutDelta(40000, c, 3000, 6000), 0);
  // Le seuil reste celui du lien : sous le seuil, rien, même si le clip a de la marge.
  assert.equal(payoutDelta(1500, c, 0, 0), 0);
  // Le budget restant limite toujours.
  assert.equal(payoutDelta(10000, { ...c, budget: 1000, spent: 800 }, 0, 0), 200);
});

test("plafond par plateforme (au choix de l'agence) : chaque lien d'un envoi a le sien", () => {
  // Mêmes montants que le plafond par clip ci-dessus, mais l'agence a choisi un plafond par plateforme.
  const c = { ...derby, maxPayout: 3000, budget: 1_000_000, spent: 0, capScope: "platform" as const };
  // Deuxième lien d'un envoi dont le premier a reçu 2 000 DA : jusqu'à son propre plafond, ce que le premier a reçu ne compte pas.
  assert.equal(payoutDelta(30000, c, 0, 2000), 3000);
  assert.equal(payoutDelta(10000, c, 0, 2000), 1500);
  // Lien déjà payé 1 000 DA, autres liens 3 000 DA : ce lien peut encore recevoir 2 000 DA.
  assert.equal(payoutDelta(30000, c, 1000, 4000), 2000);
  // Son propre plafond atteint : plus rien.
  assert.equal(payoutDelta(40000, c, 3000, 6000), 0);
  // Le seuil du lien et le budget restant s'appliquent de même.
  assert.equal(payoutDelta(1500, c, 0, 2000), 0);
  assert.equal(payoutDelta(30000, { ...c, budget: 1000, spent: 800 }, 0, 2000), 200);
  // Choix « clip », ou aucun choix (campagne d'avant l'option) : plafond par clip, partagé par l'envoi.
  assert.equal(payoutDelta(30000, { ...c, capScope: "clip" }, 0, 2000), 1000);
  assert.equal(payoutDelta(30000, { ...c, capScope: undefined }, 0, 2000), 1000);
  assert.deepEqual(CAP_SCOPES, ["clip", "platform"]);
});

test("validation des montants d'une campagne", () => {
  assert.equal(validateCampaignNumbers({ rate: 150, budget: 40000, minPayout: 300, maxPayout: 3000 }, 50000), "Le budget minimum est de 50000 DA");
  assert.match(validateCampaignNumbers({ rate: 150, budget: 60000, minPayout: 300, maxPayout: 300 }, 50000) ?? "", /supérieur/);
  assert.equal(validateCampaignNumbers({ rate: 150, budget: 60000, minPayout: 300, maxPayout: 70000 }, 50000), "Le plafond par clip ne peut pas dépasser le budget");
  // Le message nomme le plafond choisi par l'agence.
  assert.equal(validateCampaignNumbers({ rate: 150, budget: 60000, minPayout: 300, maxPayout: 70000, capScope: "clip" }, 50000), "Le plafond par clip ne peut pas dépasser le budget");
  assert.equal(validateCampaignNumbers({ rate: 150, budget: 60000, minPayout: 300, maxPayout: 70000, capScope: "platform" }, 50000), "Le plafond par plateforme ne peut pas dépasser le budget");
  assert.equal(validateCampaignNumbers({ rate: 150, budget: 60000, minPayout: 300, maxPayout: 30000 }, 50000), null);
});

test("motif d'un refus cité avec un seul signe final", () => {
  assert.equal(sentence("Logo officiel manquant"), "Logo officiel manquant.");
  assert.equal(sentence("Logo officiel manquant."), "Logo officiel manquant.");
  assert.equal(sentence("Dates absentes !"), "Dates absentes !");
});

test("comptes sociaux : code LOOP-XXXX, identifiant normalisé, code cherché dans la bio", () => {
  assert.equal(socialCode([0, 31, 32, 255]), "LOOP-A9A9");
  assert.match(socialCode([7, 100, 200, 13]), /^LOOP-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(normalizeHandle("TikTok", "  @Yacine.Clips "), "yacine.clips");
  assert.equal(normalizeHandle("TikTok", "https://www.tiktok.com/@Yacine.Clips?lang=fr"), "yacine.clips");
  assert.equal(normalizeHandle("YouTube", "youtube.com/@YacineClips/shorts"), "yacineclips");
  assert.equal(normalizeHandle("Instagram", "https://instagram.com/amira.style/"), "amira.style");
  assert.equal(normalizeHandle("Facebook", "https://www.facebook.com/TassiliSport"), "tassilisport");
  assert.equal(normalizeHandle("YouTube", "@قناة_ياسين"), "قناة_ياسين");
  for (const bad of ["", "@", "yacine clips", "https://www.instagram.com/reel/abc", "https://www.evil.com/@a/video/1", "<script>"]) {
    assert.equal(normalizeHandle(bad.includes("instagram") ? "Instagram" : "TikTok", bad), null, bad);
  }
  assert.equal(normalizeHandle("Instagram", "https://www.tiktok.com/@amira"), null, "adresse d'une autre plateforme");
  assert.equal(bioHasCode("Monteur foot ⚽ CB-7F3K", "CB-7F3K"), true);
  assert.equal(bioHasCode("code : cb-7f3k.", "CB-7F3K"), true);
  assert.equal(bioHasCode("CB-7F3KX", "CB-7F3K"), false);
  assert.equal(bioHasCode("", "CB-7F3K"), false);
  assert.equal(bioHasCode("Clips · loop-7f3k", "LOOP-7F3K"), true);
});

test("clip accepté seulement depuis le compte vérifié de sa plateforme", () => {
  assert.equal(handleInUrl("TikTok", "https://www.tiktok.com/@Yacine.Clips/video/123"), "yacine.clips");
  assert.equal(handleInUrl("YouTube", "https://www.youtube.com/@yacineclips/shorts/abc"), "yacineclips");
  assert.equal(handleInUrl("YouTube", "https://youtube.com/shorts/abc"), null);
  assert.equal(handleInUrl("TikTok", "https://vm.tiktok.com/ZM123/"), null);
  assert.equal(handleInUrl("Instagram", "https://www.instagram.com/@x/reel/1"), null);
  assert.equal(socialLinkError("TikTok", "https://www.tiktok.com/@yacine.clips/video/1", undefined), "Vérifiez d'abord votre compte TikTok (Profil → Comptes sociaux)");
  assert.equal(socialLinkError("TikTok", "https://www.tiktok.com/@yacine.clips/video/1", "yacine.clips"), null);
  assert.equal(socialLinkError("TikTok", "https://www.tiktok.com/@autre/video/1", "yacine.clips"), "Ce lien ne vient pas de votre compte TikTok vérifié (@yacine.clips)");
  assert.equal(socialLinkError("YouTube", "https://youtu.be/abc", "yacineclips"), null);
  assert.equal(socialLinkError("Instagram", "https://www.instagram.com/reel/abc", "amira.style"), null);
});

// ---------- Relevé des vues et score de risque de fraude ----------

const pt = (day: string, views: number, likes: number | null = null) => ({ day, views, likes });

test("vues gagnées par jour : écart entre relevés, jours manquants répartis, premier jour", () => {
  const h = [pt("2026-03-03", 9000), pt("2026-03-01", 1000), pt("2026-03-02", 3000)];
  assert.deepEqual(dailyGains(h).map((x) => [x.day, x.gain]), [["2026-03-01", null], ["2026-03-02", 2000], ["2026-03-03", 6000]]);
  // Publié la veille du premier relevé : ses vues sont réparties sur deux jours. Deux jours sans relevé : gain moyen.
  assert.deepEqual(dailyGains([pt("2026-03-02", 1000), pt("2026-03-05", 4000)], "2026-03-01").map((x) => x.gain), [500, 1000]);
  // Vues en baisse (correction de la plateforme) : aucun gain négatif.
  assert.equal(dailyGains([pt("2026-03-01", 5000), pt("2026-03-02", 4000)])[1].gain, 0);
});

test("score de risque : pic soudain, peu de likes, compte récent, plafond et niveaux", () => {
  const steady = [pt("2026-03-01", 1000), pt("2026-03-02", 2000), pt("2026-03-03", 3100), pt("2026-03-04", 4000)];
  const calm = fraudRisk({ history: steady, views: 4000, likes: 200, accountAgeDays: 90 });
  assert.deepEqual(calm, { score: 0, flags: [] });
  // Pic : 26 000 vues en un jour contre ~1 000 par jour avant (plus de 5 fois, plus de 5 000).
  const spiky = [...steady, pt("2026-03-05", 30000)];
  assert.deepEqual(fraudRisk({ history: spiky, views: 30000, likes: 1500, accountAgeDays: 90 }), { score: 45, flags: [RISK_SPIKE] });
  // Le pic reste signalé les jours suivants (même s'ils sont calmes), tant qu'il est dans l'historique fourni.
  assert.deepEqual(fraudRisk({ history: [...spiky, pt("2026-03-06", 30500)], views: 30500, likes: 1500, accountAgeDays: 90 }).flags, [RISK_SPIKE]);
  // Gain plus de 5 fois la moyenne mais sous 5 000 vues : pas de pic.
  assert.deepEqual(fraudRisk({ history: [pt("2026-03-01", 100), pt("2026-03-02", 200), pt("2026-03-03", 4000)], views: 4000, likes: 200, accountAgeDays: 90 }).flags, []);
  // Premier jour énorme (publication connue ; relevé à midi, 4 heures après : compté pour un jour).
  const published = Date.parse("2026-03-01T08:00:00Z");
  assert.deepEqual(fraudRisk({ history: [pt("2026-03-01", 80000)], views: 80000, likes: 4000, accountAgeDays: 90, publishedAt: published }).flags, [RISK_SPIKE]);
  // Premier relevé dix jours après la publication (clip suivi après coup) : 600 000 vues en dix jours, pas un pic.
  assert.deepEqual(fraudRisk({ history: [pt("2026-03-11", 600000)], views: 600000, likes: 30000, accountAgeDays: 90, publishedAt: published }).flags, []);
  // Jour de publication à peine entamé (publié à 21 h, relevé à 22 h) puis une journée entière : rythme comparable, pas un pic.
  const late = Date.parse("2026-03-01T21:00:00Z"), at = (iso: string) => Date.parse(iso);
  const partial = [{ ...pt("2026-03-01", 2000), at: at("2026-03-01T22:00:00Z") }, { ...pt("2026-03-02", 15000), at: at("2026-03-02T22:00:00Z") }];
  assert.deepEqual(fraudRisk({ history: partial, views: 15000, likes: 600, accountAgeDays: 90, publishedAt: late }).flags, []);
  assert.deepEqual(viewRates(partial, late).map((r) => [r.hours, r.rate]), [[1, 48000], [24, 13000]]);
  // Deux relevés rapprochés (saisie de l'équipe juste avant le relevé automatique) : intervalle compté 6 heures.
  assert.deepEqual(viewRates([{ ...pt("2026-03-01", 1000), at: at("2026-03-01T23:55:00Z") }, { ...pt("2026-03-02", 1500), at: at("2026-03-02T00:05:00Z") }]).map((r) => r.rate), [null, 2000]);
  // Peu de likes : à partir de 5 000 vues, moins de 0,5 % ; likes inconnus : jamais signalé.
  assert.deepEqual(fraudRisk({ history: [], views: 10000, likes: 49, accountAgeDays: 90 }), { score: 35, flags: [RISK_LOW_LIKES] });
  assert.deepEqual(fraudRisk({ history: [], views: 10000, likes: 50, accountAgeDays: 90 }).flags, []);
  assert.deepEqual(fraudRisk({ history: [], views: 4999, likes: 0, accountAgeDays: 90 }).flags, []);
  assert.deepEqual(fraudRisk({ history: [], views: 10000, likes: null, accountAgeDays: 90 }).flags, []);
  // Compte récent : compte LOOP, ou compte social vérifié, de moins de 7 jours.
  assert.deepEqual(fraudRisk({ history: [], views: 0, likes: null, accountAgeDays: 3 }), { score: 20, flags: [RISK_NEW_ACCOUNT] });
  assert.deepEqual(fraudRisk({ history: [], views: 0, likes: null, accountAgeDays: 90, socialAgeDays: 2 }).flags, [RISK_NEW_ACCOUNT]);
  assert.deepEqual(fraudRisk({ history: [], views: 0, likes: null, accountAgeDays: 90, socialAgeDays: 30 }).flags, []);
  // Les trois signaux : 45 + 35 + 20 = 100, plafonné à 100.
  const all = fraudRisk({ history: spiky, views: 30000, likes: 20, accountAgeDays: 1 });
  assert.deepEqual(all, { score: 100, flags: [RISK_SPIKE, RISK_LOW_LIKES, RISK_NEW_ACCOUNT] });
  assert.equal(riskLevel(0), "faible");
  assert.equal(riskLevel(29), "faible");
  assert.equal(riskLevel(35), "moyen");
  assert.equal(riskLevel(59), "moyen");
  assert.equal(riskLevel(60), "élevé");
  assert.equal(riskLevel(all.score), "élevé");
});

test("confirmations de l'équipe : clip à risque élevé, alertes d'un retrait, textes du journal et des refus", () => {
  // Risque élevé dès 60 (riskLevel) : la validation demande alors la confirmation de l'équipe.
  assert.deepEqual([0, 59, 60, 100].map(isHighRisk), [false, false, true, true]);
  assert.equal(riskAcceptedText("Derby", 60, "Samia"), "Risque élevé accepté par Samia pour le clip « Derby » (score 60/100).");
  // Retrait : clipper suspendu, clips validés à risque élevé (seuls les clips validés comptent : leurs gains sont dans le solde).
  const clips = [
    { status: "Validée", riskScore: 60 }, { status: "Validée", riskScore: 100 }, { status: "Validée", riskScore: 59 },
    { status: "En attente", riskScore: 90 }, { status: "Refusée", riskScore: 100 },
  ];
  assert.deepEqual(withdrawalRisks({ status: "Actif" }, clips), { suspended: false, riskyClips: 2 });
  assert.deepEqual(withdrawalRisks({ status: "Suspendu" }, []), { suspended: true, riskyClips: 0 });
  assert.deepEqual(withdrawalRisks({ status: "Actif" }, clips.slice(2)), { suspended: false, riskyClips: 0 });
  assert.deepEqual([hasWithdrawalRisk({ suspended: false, riskyClips: 0 }), hasWithdrawalRisk({ suspended: true, riskyClips: 0 }), hasWithdrawalRisk({ suspended: false, riskyClips: 1 })], [false, true, true]);
  assert.equal(withdrawalRiskDetail({ suspended: true, riskyClips: 0 }), "compte suspendu");
  assert.equal(withdrawalRiskDetail({ suspended: false, riskyClips: 1 }), "1 clip validé à risque élevé");
  assert.equal(withdrawalRiskDetail({ suspended: true, riskyClips: 2 }), "compte suspendu, 2 clips validés à risque élevé");
  assert.equal(withdrawalRiskDetail({ suspended: false, riskyClips: 0 }), "");
  assert.equal(withdrawalRiskAcceptedText(12500, "Lina", "compte suspendu", "Samia"), "Alerte de risque acceptée par Samia pour le retrait de 12 500 DA de Lina : compte suspendu.");
  // Montant ou budget changé depuis l'affichage (409).
  assert.equal(amountChangedText(1200000, 120000), "Le montant de cette opération est de 1 200 000 DA, et non 120 000 DA : vérifiez-la de nouveau");
  assert.equal(fundingChangedText(115000, 0), "Le budget de cette campagne a changé pendant votre examen : 115 000 DA seront débités à l'agence, et non 0 DA. Vérifiez-la de nouveau");
});

test("risque d'un clip : âges à l'envoi, jour de publication seulement si l'historique est complet", () => {
  const sent = Date.parse("2026-03-01T10:00:00Z"), day = 86_400_000;
  const accounts = { userCreatedAt: sent - 2 * day, socialVerifiedAt: null };
  // Compte de 2 jours à l'envoi ; un premier relevé de 80 000 vues le jour même : pic.
  assert.deepEqual(clipRisk({ createdAt: sent, views: 80000, likes: 4000 }, [pt("2026-03-01", 80000, 4000)], accounts),
    { score: 65, flags: [RISK_SPIKE, RISK_NEW_ACCOUNT] });
  // Historique plus long que la fenêtre : le premier relevé gardé n'est qu'une base (pas de faux pic au premier jour).
  const long = Array.from({ length: RISK_WINDOW_DAYS + 2 }, (_, i) => pt(utcDay(sent + i * day), 80000 + i * 1000, 5000));
  assert.deepEqual(clipRisk({ createdAt: sent, views: long.at(-1)!.views, likes: 5000 }, long, { userCreatedAt: sent - 90 * day, socialVerifiedAt: sent - 3 * day }).flags, [RISK_NEW_ACCOUNT]);
  // Compte social vérifié après l'envoi du clip : ignoré.
  assert.deepEqual(clipRisk({ createdAt: sent, views: 0, likes: null }, [], { userCreatedAt: null, socialVerifiedAt: sent + day }).flags, []);
});

test("mode simulé : croissance déterministe, rapide puis plus lente, jamais en baisse ; likes de 3 à 8 %", () => {
  const id = "p_demo";
  assert.deepEqual(simulatedStats(id, 30, { views: 0, likes: null, lastAgeHours: null }), simulatedStats(id, 30, { views: 0, likes: null, lastAgeHours: null }));
  // Relevé toutes les 6 heures pendant 10 jours.
  let last = { views: 0, likes: null as number | null, lastAgeHours: null as number | null };
  const gains: number[] = [];
  for (let h = 6; h <= 240; h += 6) {
    const s = simulatedStats(id, h, last);
    assert.ok(s.views >= last.views, "les vues ne baissent jamais");
    gains.push(s.views - last.views);
    last = { views: s.views, likes: s.likes, lastAgeHours: h };
  }
  const firstDay = gains.slice(0, 4).reduce((a, b) => a + b, 0), lastDay = gains.slice(-4).reduce((a, b) => a + b, 0);
  assert.ok(firstDay > lastDay * 3, `ralentissement attendu (${firstDay} puis ${lastDay})`);
  const { reach, likeRate } = simulatedProfile(id);
  assert.ok(reach >= 3000 && reach <= 60000 && likeRate >= 0.03 && likeRate <= 0.08);
  assert.ok(last.likes! / last.views >= 0.025 && last.likes! / last.views <= 0.085);
  // Un clip déjà relevé repart de ses vues ; des likes inconnus sont estimés sur toutes les vues.
  const next = simulatedStats(id, 60, { views: 20000, likes: null, lastAgeHours: 54 });
  assert.ok(next.views >= 20000 && next.views < 30000);
  assert.ok(next.likes >= next.views * 0.03 && next.likes <= next.views * 0.08);
});

test("historique simulé des données d'exemple : un relevé par jour jusqu'au dernier, pic sur demande", () => {
  const created = Date.parse("2026-03-01T08:00:00Z"), end = Date.parse("2026-03-05T15:00:00Z");
  const h = simulatedHistory("p_x", created, end, 12000);
  assert.deepEqual(h.map((x) => x.day), ["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05"]);
  assert.equal(h.at(-1)!.views, 12000);
  assert.equal(h.at(-1)!.at, end);
  assert.ok(h.every((x, i) => i === 0 || x.views >= h[i - 1].views));
  const spike = simulatedHistory("p_x", created, end, 50000, { spike: true, likeRate: 0.001 });
  assert.equal(fraudRisk({ history: spike, views: 50000, likes: spike.at(-1)!.likes, accountAgeDays: 90 }).score, 80);
  // Premier relevé (vues de référence du classement) : une heure après l'envoi, sur la même courbe, avant celui de 22 h ;
  // aucun pour un clip sans relevé.
  const first = simulatedFirstViews("p_x", created, end, 12000)!;
  assert.ok(first > 0 && first < h[0].views, String(first));
  assert.equal(simulatedFirstViews("p_x", created, end, 50000, { spike: true }), Math.round((50000 * 0.02) / 24));
  assert.equal(simulatedFirstViews("p_x", created, created + 30 * 60_000, 500), null);
  assert.equal(simulatedFirstViews("p_x", created, created + 3_600_000, 500), 500);
  assert.equal(viewsTrackedText("Admin", 1, 0), "Vues relevées par Admin : 1 clip mis à jour.");
  assert.equal(viewsTrackedText("Admin", 7, 2), "Vues relevées par Admin : 7 clips mis à jour, 2 en erreur.");
});

test("score des données d'exemple stable à toute heure : un clip ordinaire n'a jamais de pic, le clip suspect toujours", () => {
  const day = 86_400_000, start = Date.parse("2026-03-10T00:00:00Z");
  const clips = [{ views: 48200, days: 2 }, { views: 12500, days: 2 }, { views: 63400, days: 8 }, { views: 9800, days: 6 }, { views: 18800, days: 5 }, { views: 31200, days: 1 }, { views: 1600, days: 0 }];
  // Même suivi que les seeds : dernier relevé 2 heures avant « maintenant », fenêtre de gains de 7 jours pour un clip validé.
  for (let now = start; now < start + day; now += 10 * 60_000) {
    for (const [k, c] of clips.entries()) {
      const createdAt = now - (c.days + 1) * day, endAt = Math.min(now - 2 * 3_600_000, createdAt + day + 7 * day);
      const h = simulatedHistory(`p_${k}`, createdAt, endAt, c.views);
      const r = clipRisk({ createdAt, views: c.views, likes: h.at(-1)!.likes }, h, { userCreatedAt: createdAt - 90 * day, socialVerifiedAt: null });
      assert.deepEqual(r.flags, [], `${new Date(now).toISOString()} clip ${k}`);
    }
    const createdAt = now - 2 * day, h = simulatedHistory("p_suspect", createdAt, now - 2 * 3_600_000, 52900, { spike: true, likeRate: 0.0007 });
    assert.equal(clipRisk({ createdAt, views: 52900, likes: h.at(-1)!.likes }, h, { userCreatedAt: createdAt - 60 * day, socialVerifiedAt: null }).score, 80, new Date(now).toISOString());
  }
});

test("messagerie : extrait des notifications, campagnes de LOOP, conversations et non lus", () => {
  assert.equal(messageExcerpt("  Bonjour,\n  une question  "), "Bonjour, une question");
  const long = messageExcerpt("Bonjour, le festival accepte-t-il des extraits sous-titrés en arabe et en français ?");
  assert.ok(long.length <= 61 && long.endsWith("…") && !long.includes(" …"), long);
  assert.equal(replyText(null, "Kahwa", "Oui."), `L'équipe ${BRAND_NAME} a répondu sur « Kahwa » : « Oui. »`);
  assert.deepEqual([isTeamCampaign(null, null), isTeamCampaign("a1", "admin"), isTeamCampaign("a1", "agence")], [true, true, false]);
  const m = (id: string, senderId: string, at: number, readAt: number | null = null) => ({ id, campaignId: "c1", clipperId: "k1", senderId, body: id, createdAt: at, readAt });
  const rows = [m("r", "ag", 2), m("q", "k1", 1, 2), m("q2", "k1", 3), { ...m("o", "k2", 5), clipperId: "k2" }];
  const [other, thread] = messageThreads(rows, false);
  assert.deepEqual([other.id, thread.id, thread.unread, thread.awaiting, thread.messages.map((x) => x.id)], ["c1~k2", "c1~k1", 1, true, ["q", "r", "q2"]]);
  assert.equal(messageThreads(rows, true)[1].unread, 1);
});

// ---------- Classement hebdomadaire (semaines du lundi au dimanche, heure d'Alger : UTC+1 sans heure d'été) ----------

const at = (iso: string) => Date.parse(iso);
const iso = (ms: number) => new Date(ms).toISOString();

test("semaine du classement : lundi 00:00 à dimanche 24:00 heure d'Alger, clé ISO", () => {
  // Dimanche 18 octobre 2026 à 23:59:59 à Alger (22:59:59 UTC) : encore la semaine 42 ; une seconde plus tard, la 43.
  assert.deepEqual([iso(weekStart(at("2026-10-18T22:59:59Z"))), weekKey(at("2026-10-18T22:59:59Z"))], ["2026-10-11T23:00:00.000Z", "2026-W42"]);
  assert.deepEqual([iso(weekStart(at("2026-10-18T23:00:00Z"))), weekKey(at("2026-10-18T23:00:00Z"))], ["2026-10-18T23:00:00.000Z", "2026-W43"]);
  // Lundi 00:30 UTC est déjà lundi 01:30 à Alger ; dimanche 23:30 UTC aussi (lundi 00:30 à Alger).
  assert.equal(weekKey(at("2026-10-19T00:30:00Z")), "2026-W43");
  assert.equal(weekKey(at("2026-10-25T23:30:00Z")), "2026-W44");
  assert.deepEqual(weekBounds("2026-W43"), { start: at("2026-10-18T23:00:00Z"), end: at("2026-10-25T23:00:00Z") });
  assert.equal(weekNumber("2026-W43"), 43);
  // Changement d'année : 2026 a 53 semaines ISO (1er janvier un jeudi), le 1er janvier 2027 est dans la 53e, la
  // semaine 1 de 2027 commence lundi 4 janvier (dimanche 3 à 23:00 UTC). 2025 n'a que 52 semaines.
  assert.equal(weekKey(at("2027-01-01T12:00:00Z")), "2026-W53");
  assert.equal(weekKey(at("2027-01-03T23:00:00Z")), "2027-W01");
  assert.equal(weekKey(at("2025-12-29T10:00:00Z")), "2026-W01");
  assert.deepEqual(weekBounds("2027-W01"), { start: at("2027-01-03T23:00:00Z"), end: at("2027-01-10T23:00:00Z") });
  for (const bad of ["2025-W53", "2026-W00", "2026-W54", "2026-43", "W43", ""]) assert.equal(weekBounds(bad), null, bad);
  // Chaque instant d'une année tombe dans la semaine dont les bornes l'encadrent.
  for (let t = at("2026-01-01T00:00:00Z"); t < at("2027-01-15T00:00:00Z"); t += 3 * 3_600_000 + 17 * 60_000) {
    const b = weekBounds(weekKey(t))!;
    assert.ok(b.start <= t && t < b.end && b.end - b.start === 7 * 86_400_000, iso(t));
  }
});

test("semaines à clôturer : la semaine écoulée, les semaines manquées (8 au plus), rien deux fois", () => {
  const now = at("2026-10-20T10:00:00Z");
  assert.deepEqual(weeksToClose(null, now), ["2026-W42"]);
  assert.deepEqual(weeksToClose("2026-W42", now), []);
  assert.deepEqual(weeksToClose("2026-W43", now), []);
  assert.deepEqual(weeksToClose("2026-W40", now), ["2026-W41", "2026-W42"]);
  assert.deepEqual(weeksToClose("2026-W52", at("2027-01-05T00:00:00Z")), ["2026-W53"]);
  assert.deepEqual(weeksToClose("2026-W20", now), ["2026-W35", "2026-W36", "2026-W37", "2026-W38", "2026-W39", "2026-W40", "2026-W41", "2026-W42"]);
  assert.deepEqual(weeksToClose("n'importe quoi", now), ["2026-W42"]);
  // Lundi 00:10 à Alger (dimanche 23:10 UTC) : la semaine qui vient de finir est due.
  assert.deepEqual(weeksToClose("2026-W41", at("2026-10-18T23:10:00Z")), ["2026-W42"]);
  // Relevé du jour UTC fait avant le début de la semaine : gardé par un relevé fait après (dimanche 23:00-24:00 UTC).
  assert.equal(keepsWeekReading(at("2026-10-18T18:00:00Z"), at("2026-10-18T23:30:00Z")), true);
  assert.equal(keepsWeekReading(at("2026-10-18T12:00:00Z"), at("2026-10-18T18:00:00Z")), false);
  assert.equal(keepsWeekReading(at("2026-10-19T06:00:00Z"), at("2026-10-19T12:00:00Z")), false);
});

test("vues validées de la semaine et classement : écart entre relevés, ex æquo, suspendus, primes du top 10", () => {
  const { start, end } = weekBounds("2026-W43")!;
  const r = (publicationId: string, views: number, when: string) => ({ publicationId, views, at: at(when) });
  const readings = [
    // a : relevés avant, pendant et après la semaine ; le relevé exact du lundi 00:00 à Alger compte dans la semaine.
    r("a", 1000, "2026-10-17T22:00:00Z"), r("a", 1500, "2026-10-18T22:00:00Z"), r("a", 4000, "2026-10-21T22:00:00Z"), r("a", 6000, "2026-10-25T22:00:00Z"), r("a", 9000, "2026-10-26T06:00:00Z"),
    // b : premier relevé pendant la semaine (clip soumis pendant) : seules les vues gagnées depuis ce relevé comptent.
    r("b", 2500, "2026-10-20T10:00:00Z"), r("b", 4000, "2026-10-23T10:00:00Z"),
    // c : premier relevé au lundi 00:00 à Alger exactement (dans la semaine) : ses 3 000 vues d'avant ne comptent pas.
    r("c", 3000, "2026-10-18T23:00:00Z"), r("c", 5000, "2026-10-22T12:00:00Z"),
    // d : seulement avant la semaine ; e : vues corrigées à la baisse (aucun gain négatif) ; h : un seul relevé, le premier.
    r("d", 7000, "2026-10-10T10:00:00Z"), r("e", 900, "2026-10-17T10:00:00Z"), r("e", 800, "2026-10-20T10:00:00Z"), r("h", 1_000_000, "2026-10-20T10:00:00Z"),
  ];
  const gains = weekGains(readings, start, end);
  assert.deepEqual(Object.fromEntries(gains), { a: 4500, b: 1500, c: 2000, d: 0, e: 0, h: 0 });
  const day = 86_400_000;
  const clips = [
    { id: "a", userId: "u1", status: "Validée" }, { id: "b", userId: "u2", status: "Validée" }, { id: "c", userId: "u3", status: "Validée" },
    { id: "d", userId: "u4", status: "Validée" }, { id: "e", userId: "u4", status: "Validée" }, { id: "x", userId: "u2", status: "En attente" },
  ];
  // u2 et u5 : 1 500 vues chacun ; u5, inscrit plus tôt, passe devant. u3 est suspendu ; u4 n'a pas de vue cette semaine.
  const all = [...clips, { id: "f", userId: "u5", status: "Validée" }, { id: "g", userId: "u6", status: "Refusée" }];
  const g2 = new Map([...gains, ["f", 1500], ["x", 99999], ["g", 50000]]);
  const users = [{ id: "u1", createdAt: 5 * day, status: "Actif" }, { id: "u2", createdAt: 3 * day, status: "Actif" }, { id: "u3", createdAt: 1 * day, status: "Suspendu" },
    { id: "u4", createdAt: 2 * day, status: "Actif" }, { id: "u5", createdAt: 1 * day, status: "Actif" }, { id: "u6", createdAt: 1 * day, status: "Actif" }];
  const prizes = [10000, 7000, 0, 4000, 3000, 2500, 2000, 1500, 1000, 1000];
  assert.deepEqual(weeklyRanking(all, g2, users, prizes), [
    { rank: 1, userId: "u1", views: 4500, prize: 10000 }, { rank: 2, userId: "u5", views: 1500, prize: 7000 }, { rank: 3, userId: "u2", views: 1500, prize: 0 },
  ]);
  // Au-delà du 10e : classé, sans prime.
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `k${i}`, userId: `m${i}`, status: "Validée" }));
  const ranked = weeklyRanking(many, new Map(many.map((c, i) => [c.id, 1000 - i])), many.map((c, i) => ({ id: c.userId, createdAt: i, status: "Actif" })), prizes);
  assert.deepEqual([ranked.length, ranked[9].prize, ranked[10].prize, ranked[11].rank], [12, 1000, 0, 12]);
});

test("classement : les vues d'avant la soumission ne comptent jamais (vues au premier relevé du clip)", () => {
  const { start, end } = weekBounds("2026-W43")!;
  const r = (publicationId: string, views: number, when: string) => ({ publicationId, views, at: at(when) });
  // Vieille vidéo à 1 000 000 de vues soumise le mardi : premier relevé à 1 000 000, puis 1 000 400 ; clip neuf : 200, puis 5 000.
  const readings = [r("vieux", 1_000_000, "2026-10-20T10:00:00Z"), r("vieux", 1_000_400, "2026-10-24T10:00:00Z"), r("neuf", 200, "2026-10-20T10:00:00Z"), r("neuf", 5_000, "2026-10-24T10:00:00Z")];
  assert.deepEqual(Object.fromEntries(weekGains(readings, start, end)), { vieux: 400, neuf: 4_800 });
  const clips = [{ id: "vieux", userId: "u1", status: "Validée" }, { id: "neuf", userId: "u2", status: "Validée" }];
  const users = [{ id: "u1", createdAt: 1, status: "Actif" }, { id: "u2", createdAt: 2, status: "Actif" }];
  assert.deepEqual(weeklyRanking(clips, weekGains(readings, start, end), users, [10_000, 7_000]), [
    { rank: 1, userId: "u2", views: 4_800, prize: 10_000 }, { rank: 2, userId: "u1", views: 400, prize: 7_000 },
  ]);
  // Relevé du premier jour remplacé par un relevé plus tardif du même jour (un relevé gardé par jour UTC) : les vues au
  // premier relevé (publications.first_views) restent la référence exacte, sans perdre les vues gagnées ce jour-là.
  const sameDay = [r("jour", 9_000, "2026-10-20T22:00:00Z"), r("jour", 12_000, "2026-10-23T22:00:00Z")];
  assert.deepEqual(Object.fromEntries(weekGains(sameDay, start, end, firstViewsOf([{ id: "jour", firstViews: 1_000 }]))), { jour: 11_000 });
  assert.deepEqual(Object.fromEntries(weekGains(sameDay, start, end)), { jour: 3_000 });
  // Un relevé avant la semaine reste la référence ; un clip jamais relevé (firstViews null) n'a pas de référence.
  const old = [r("ancien", 1_500, "2026-10-18T22:00:00Z"), r("ancien", 4_000, "2026-10-21T22:00:00Z")];
  assert.deepEqual(Object.fromEntries(weekGains(old, start, end, firstViewsOf([{ id: "ancien", firstViews: 100 }]))), { ancien: 2_500 });
  assert.deepEqual([...firstViewsOf([{ id: "jamais", firstViews: null }, { id: "zéro", firstViews: 0 }])], [["zéro", 0]]);
  // Semaine suivante : la référence devient le dernier relevé d'avant (les 400 vues ne comptent pas deux fois).
  const next = weekBounds("2026-W44")!;
  assert.deepEqual(Object.fromEntries(weekGains([...readings, r("vieux", 1_000_900, "2026-10-28T10:00:00Z")], next.start, next.end)), { vieux: 500, neuf: 0 });
});

test("textes du classement : libellé de la prime, notification, journal", () => {
  assert.deepEqual([rankText(1), rankText(2), rankText(10)], ["1er", "2e", "10e"]);
  assert.equal(prizeLabel("2026-W43", 1), "Prime classement · semaine 43 (1er)");
  assert.equal(prizeNotice("2026-W43", 3, 5000), "Vous êtes 3e du classement de la semaine 43 : +5 000 DA");
  assert.equal(prizeNotice("2026-W09", 1, 12345678), "Vous êtes 1er du classement de la semaine 9 : +12 345 678 DA");
  assert.equal(weekClosedText("2026-W43", 0, 0), "Classement de la semaine 43 clôturé : aucune prime versée.");
  assert.equal(weekClosedText("2026-W43", 1, 10000), "Classement de la semaine 43 clôturé : 1 prime versée (10 000 DA).");
  assert.equal(weekClosedText("2026-W43", 10, 37000), "Classement de la semaine 43 clôturé : 10 primes versées (37 000 DA).");
});

test("parrainage : codes, parrain accepté, décision de la prime et textes", () => {
  assert.equal(referralCode([0, 1, 2, 3, 31, 32, 255, 100]), "ABCD9A9E");
  assert.match(referralCode(Array.from({ length: 8 }, (_, i) => i * 37)), /^[A-HJ-NP-Z2-9]{8}$/);
  assert.deepEqual(["  yacine26 ", "1A2B3C4D", "abc", "x".repeat(17), "YAC-INE", 42, null].map(normalizeReferralCode), ["YACINE26", "1A2B3C4D", null, null, null, null, null]);
  assert.equal(referralFirstName("  Nour El Houda Saidi "), "Nour");
  // Boîte mail : majuscules, sous-adresse « +étiquette », points de Gmail (et googlemail.com) ignorés ; ailleurs les points comptent.
  assert.deepEqual(
    [" Y.acine+Parrain2@Gmail.com ", "yacine@googlemail.com", "ya.cine+x@loop.demo", "yacine@loop.demo", "sans-arobase"].map(mailboxKey),
    ["yacine@gmail.com", "yacine@gmail.com", "ya.cine@loop.demo", "yacine@loop.demo", "sans-arobase"],
  );
  const yacine = { id: "y", role: "clipper", status: "Actif", email: "yacine@gmail.com" };
  const nour = (v: Partial<{ id: string; role: string; email: string }> = {}) => ({ id: "n", role: "clipper", email: "nour@gmail.com", ...v });
  assert.equal(acceptedReferrer(yacine, nour()), yacine);
  assert.equal(acceptedReferrer(yacine, nour({ role: "agence" })), null);
  assert.equal(acceptedReferrer(yacine, nour({ id: "y" })), null);
  assert.equal(acceptedReferrer({ ...yacine, status: "Suspendu" }, nour()), null);
  assert.equal(acceptedReferrer({ ...yacine, role: "agence" }, nour()), null);
  assert.equal(acceptedReferrer(null, nour()), null);
  // Auto-parrainage : un second compte de la même boîte mail que le parrain n'est pas son filleul.
  assert.equal(acceptedReferrer(yacine, nour({ email: "ya.cine+2@gmail.com" })), null);
  assert.equal(acceptedReferrer(yacine, nour({ email: "YACINE@googlemail.com" })), null);
  assert.equal(payoutKey(" 0021234567 Clé-89 "), payoutKey("0021234567clé89"));
  // Comptes de retrait connus de chacun : profil et demandes de retrait (comptes enregistrés avec elles).
  const parrain = (v: Partial<{ status: string; payoutAccounts: (string | null)[]; email: string }> = {}) => ({ status: "Actif", payoutAccounts: ["0021234567 clé 89"], email: "yacine@gmail.com", ...v });
  const filleul = (v: Partial<{ status: string; payoutAccounts: (string | null)[]; email: string; riskyClips: number }> = {}) =>
    ({ status: "Actif", payoutAccounts: ["00799999001234567890"], email: "nour@gmail.com", riskyClips: 0, ...v });
  assert.equal(referralDecision(parrain(), filleul()), "pay");
  assert.equal(referralDecision(parrain(), filleul({ payoutAccounts: ["0021234567 CLÉ 89"] })), "same-account");
  // Compte commun caché par un changement de compte : le filleul a changé de compte après sa demande, ou le parrain a changé
  // le sien avant la validation ; leurs demandes de retrait gardent l'ancien compte.
  assert.equal(referralDecision(parrain(), filleul({ payoutAccounts: ["00799999001234567890", "0021234567-clé-89"] })), "same-account");
  assert.equal(referralDecision(parrain({ payoutAccounts: ["00799999000000000001", "00799999001234567890"] }), filleul()), "same-account");
  assert.equal(referralDecision(parrain({ status: "Suspendu", payoutAccounts: [null] }), filleul({ payoutAccounts: ["1"] })), "suspended");
  assert.equal(referralDecision(parrain(), filleul({ status: "Suspendu" })), "referee-suspended");
  assert.equal(referralDecision(parrain(), filleul({ email: "y.a.c.i.n.e+filleul@gmail.com" })), "same-email");
  assert.equal(referralDecision(parrain(), filleul({ riskyClips: 2 })), "risky-clips");
  // Ordre des raisons : la suspension d'abord, puis le même compte, la même boîte mail, enfin les clips à risque élevé.
  assert.equal(referralDecision(parrain({ status: "Suspendu" }), filleul({ status: "Suspendu", riskyClips: 1 })), "suspended");
  assert.equal(referralDecision(parrain(), filleul({ payoutAccounts: ["0021234567clé89"], email: "yacine+2@gmail.com", riskyClips: 1 })), "same-account");
  // Comptes vides : jamais « le même compte ».
  assert.equal(referralDecision(parrain({ payoutAccounts: [null, ""] }), filleul({ payoutAccounts: ["", null, " - "] })), "pay");
  assert.equal(referralLabel("Karim Belkacem"), "Parrainage · premier retrait de Karim Belkacem");
  assert.equal(referralNotice("Karim Belkacem", 1000), "Karim Belkacem a fait son premier retrait : +1 000 DA de parrainage");
  assert.deepEqual((["suspended", "referee-suspended", "same-account", "same-email", "risky-clips"] as const).map((r) => referralRefusedText("Yacine Benali", "Lina Mansouri", r)), [
    "Prime de parrainage non versée : Yacine Benali, parrain de Lina Mansouri, est suspendu.",
    "Prime de parrainage non versée : Lina Mansouri, filleul de Yacine Benali, est suspendu.",
    "Prime de parrainage non versée : Lina Mansouri retire vers le même compte que son parrain Yacine Benali.",
    "Prime de parrainage non versée : Lina Mansouri utilise la même boîte mail que son parrain Yacine Benali.",
    "Prime de parrainage non versée : Lina Mansouri, filleul de Yacine Benali, a des clips validés à risque élevé.",
  ]);
});

test("propriété de la vidéo d'un clip : refus, vérifiée, vérification manuelle, simulée, et propriétés payables", () => {
  // Campagne mise en ligne le 10/03/2026 à 09:00, heure d'Alger (08:00 UTC).
  const start = Date.parse("2026-03-10T08:00:00Z"), after = Date.parse("2026-03-12T17:30:00Z"), before = Date.parse("2026-03-09T23:15:00Z");
  assert.equal(algiersDateTime(start), "10/03/2026 09:00");
  // Minuit passé à Alger, pas encore en UTC : le jour d'Alger.
  assert.equal(algiersDateTime(before), "10/03/2026 00:15");
  const found = (owner: boolean | null, publishedAt: number | null) => ({ status: "found" as const, owner, publishedAt });
  // Vidéo d'un autre compte : refusée, même si sa date est acceptable ou inconnue.
  for (const at of [after, before, null]) {
    assert.deepEqual(ownershipDecision("YouTube", "yacineclips", found(false, at), start), { refuse: "Cette vidéo n'a pas été publiée par votre compte YouTube vérifié (@yacineclips)" });
  }
  // Publiée avant la mise en ligne de la campagne : refusée, que l'auteur soit confirmé ou inconnu ; à l'heure exacte : acceptée.
  for (const owner of [true, null]) {
    assert.deepEqual(ownershipDecision("Facebook", "dzsketchs", found(owner, before), start), {
      refuse: "Cette vidéo a été publiée le 10/03/2026 00:15, avant la mise en ligne de la campagne le 10/03/2026 09:00 (heure d'Alger) : seules les vidéos publiées après sont acceptées",
    });
  }
  assert.deepEqual(ownershipDecision("YouTube", "yacineclips", found(true, start), start), { ownership: "verified", note: "Vérifiée par l'API YouTube : vidéo du compte @yacineclips, publiée le 10/03/2026 09:00 (heure d'Alger)" });
  assert.deepEqual(ownershipDecision("Instagram", "amira.style", found(true, after), start), { ownership: "verified", note: "Vérifiée par l'API Instagram : vidéo du compte @amira.style, publiée le 12/03/2026 18:30 (heure d'Alger)" });
  // Réponse incomplète : jamais vérifiée, vérification manuelle avec la raison.
  assert.deepEqual(ownershipDecision("Facebook", "dzsketchs", found(null, after), start), { ownership: "manual", note: "L'API Facebook ne permet pas de comparer l'auteur de la vidéo au compte @dzsketchs : propriété à vérifier par l'équipe" });
  assert.deepEqual(ownershipDecision("YouTube", "yacineclips", found(true, null), start), { ownership: "manual", note: "Date de publication non communiquée par l'API YouTube : propriété à vérifier par l'équipe" });
  const manual = (status: "unconfigured" | "failed" | "unsupported" | "not_found") => ownershipDecision("TikTok", "yacine.clips", { status }, start);
  assert.deepEqual(manual("unconfigured"), { ownership: "manual", note: "Clés d'API TikTok absentes : propriété à vérifier par l'équipe" });
  assert.deepEqual(manual("failed"), { ownership: "manual", note: "API TikTok indisponible à l'envoi : propriété à vérifier par l'équipe" });
  assert.deepEqual(manual("unsupported"), { ownership: "manual", note: "Aucune API TikTok autorisée pour ce contrôle : propriété à vérifier par l'équipe" });
  assert.deepEqual(manual("not_found"), { ownership: "manual", note: "Vidéo introuvable par l'API TikTok : propriété à vérifier par l'équipe" });
  assert.deepEqual(ownershipDecision("YouTube", "yacineclips", { status: "simulated" }, start), { ownership: "simulated", note: "Mode simulé (sans clés d'API YouTube) : propriété non vérifiée" });
  // Payable : vérifiée ou confirmée ; simulée seulement en mode simulé ; jamais à vérifier (ni une valeur inconnue).
  assert.deepEqual(payableOwnerships(false), ["verified", "confirmed"]);
  assert.deepEqual(payableOwnerships(true), ["verified", "confirmed", "simulated"]);
  for (const [ownership, prod, sim] of [["verified", true, true], ["confirmed", true, true], ["simulated", false, true], ["manual", false, false], ["", false, false]] as const) {
    assert.equal(ownershipPayable(ownership, false), prod, ownership);
    assert.equal(ownershipPayable(ownership, true), sim, ownership);
  }
  // Trace de la confirmation par l'équipe : la raison de la vérification manuelle est gardée.
  assert.equal(ownershipConfirmedNote("Samia Admin", "Vidéo introuvable par l'API Facebook : propriété à vérifier par l'équipe"),
    "Confirmée par Samia Admin après vérification manuelle (Vidéo introuvable par l'API Facebook : propriété à vérifier par l'équipe)");
  assert.equal(ownershipConfirmedNote("Samia Admin", null), "Confirmée par Samia Admin après vérification manuelle");
  assert.equal(ownershipConfirmedText("Derby en 30 s", "Samia Admin"), "Propriété de la vidéo « Derby en 30 s » confirmée par Samia Admin (vérification manuelle).");
  assert.match(OWNERSHIP_UNCONFIRMED, /confirmez-le pour valider ce clip$/);
  assert.equal(OWNERSHIP_LEGACY_NOTE, "Clip soumis avant le contrôle de propriété : propriété à vérifier par l'équipe");
});

// Règles communes au serveur et à la version autonome (avant : une copie dans chacun, lib/server/password.ts,
// web/offline/password.ts, services/social.ts, web/offline/services.ts) : mêmes réponses qu'avant la mise en commun.
test("mot de passe : au moins 8 caractères, une lettre et un chiffre de toute écriture", () => {
  const cases: [string, boolean][] = [
    ["", false], ["abc", false], ["abcdefgh", false], ["12345678", false], ["abcdefg1", true], ["ABCDEFG1", true], ["abc 1234", true], ["Abcdef7", false],
    ["        1a", true], ["a1a1a1a1", true], ["motdepasse2026", true],
    // Lettres arabes ou accentuées, chiffres arabes (٠ à ٩) : comptés depuis l'audit final (M4).
    ["ٌكلمةسر12", true], ["éééééé12", true], ["كلمةسر١٢", true], ["Mot2passé", true],
    // Toujours une lettre et un chiffre : pas de chiffre, pas de lettre, ou trop court.
    ["كلمةسرسرية", false], ["١٢٣٤٥٦٧٨", false], ["!!!!!!12", false], ["éé١٢", false],
  ];
  assert.deepEqual(cases.map(([p]) => strongEnough(p)), cases.map(([, ok]) => ok));
});

test("comptes sociaux : « @compte » du profil à la vérification et au retrait, textes communs", () => {
  assert.equal(handleKey("TikTok"), "tiktok");
  assert.deepEqual(handlesAfterVerify({ instagram: "@amira.style" }, "TikTok", "amira.oran"), { instagram: "@amira.style", tiktok: "@amira.oran" });
  // Un nouveau compte vérifié remplace l'ancien « @compte » de sa plateforme ; le profil reçu n'est pas modifié.
  const before = { tiktok: "@ancien" };
  assert.deepEqual(handlesAfterVerify(before, "TikTok", "nouveau"), { tiktok: "@nouveau" });
  assert.deepEqual(before, { tiktok: "@ancien" });
  const profile = { instagram: "@amira.style", tiktok: "@amira.oran" };
  assert.deepEqual(handlesAfterRemove(profile, "TikTok", "amira.oran"), { instagram: "@amira.style" });
  assert.deepEqual(profile, { instagram: "@amira.style", tiktok: "@amira.oran" });
  // Le profil montre un autre compte (donnée ancienne) : rien à changer.
  assert.equal(handlesAfterRemove(profile, "Instagram", "autre.compte"), null);
  assert.equal(handlesAfterRemove({}, "Facebook", "dzsketchs"), null);
  assert.equal(socialVerifiedExistsText("Instagram"), "Vous avez déjà un compte Instagram vérifié : retirez-le d'abord pour en changer");
  assert.equal(socialVerifiedText("Amira Khelifi", "Facebook", "dzsketchs"), "Amira Khelifi a vérifié son compte Facebook @dzsketchs.");
  assert.equal(socialRemovedText("Amira Khelifi", "TikTok", "amira.oran"), "Amira Khelifi a retiré son compte TikTok @amira.oran.");
});
