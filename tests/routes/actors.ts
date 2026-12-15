// Acteurs des tests de routes, créés par les vraies routes quand c'est possible : agence et clipper inscrits avec leur
// code email, crédit d'agence rechargé par virement puis confirmé par l'équipe, campagne créée puis approuvée,
// compte social ajouté puis vérifié (mode simulé, NODE_ENV « test »). Seul le compte admin est inséré en base (comme
// scripts/seed.mts le fait en production avec ADMIN_EMAIL et ADMIN_PASSWORD).
import assert from "node:assert/strict";
import { getDb, schema } from "../../lib/server/db";
import { newId } from "../../lib/server/ids";
import { hashPassword } from "../../lib/server/password";
import type { TeamArea } from "../../lib/server/team";
import { totpCode, totpStep } from "../../lib/server/totp";
import { client, statusOf, type ApiResult, type Client } from "./harness";

export const PASSWORD = "Essai2026pass";
let n = 0;
/** Adresse IP propre à chaque acteur : les limites de requêtes par IP ne se mélangent pas. */
const nextIp = () => `198.51.100.${(++n % 250) + 1}`;

export const ok = <T>(r: ApiResult<T>, label: string): ApiResult<T> => {
  assert.ok(r.status >= 200 && r.status < 300, `${label} : ${statusOf(r)}`);
  return r;
};
export const fails = (r: ApiResult, status: number, message?: string | RegExp) => {
  assert.equal(r.status, status, `attendu ${status}, reçu ${statusOf(r)}`);
  if (message !== undefined) assert.match(String(r.data?.error ?? ""), typeof message === "string" ? new RegExp(message.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) : message);
};

export type Actor = Client & { id: string; email: string; displayName: string };

/** Inscription par les routes (code email renvoyé à l'interface sans Resend, hors production). */
export async function signup(role: "clipper" | "agence", { ref, email }: { ref?: string; email?: string } = {}): Promise<Actor> {
  const c = client({ ip: nextIp() });
  const i = n;
  const name = `${role === "agence" ? "Agence" : "Clipper"} ${i}`;
  email ??= `${role}${i}-${newId().slice(0, 6)}@test.dz`;
  const r = ok(await c("POST", "/api/auth/signup", { role, name, contact: role === "agence" ? "Contact" : undefined, email, country: "Algérie", password: PASSWORD, terms: true, adult: true, ref }), "inscription");
  ok(await c("POST", "/api/auth/verify", { email, code: r.data.devCode }), "code email");
  const me = (await c("GET", "/api/state")).data.me;
  return Object.assign(c, { id: me.id as string, email, displayName: name });
}

/**
 * Compte de l'équipe, inséré en base puis connecté par la route de connexion : première connexion, la double
 * authentification est activée avec la clé proposée et le code qu'en tirerait l'application (`totpSecret`).
 * rights : droits du membre (lib/server/team.ts) ; par défaut, l'accès complet.
 */
export async function admin({ rights = null }: { rights?: TeamArea[] | null } = {}): Promise<Actor & { totpSecret: string }> {
  const db = await getDb();
  const id = newId(), email = `equipe${++n}@test.dz`, name = rights ? `Équipe (${rights.join(", ")})` : "Équipe";
  await db.insert(schema.users).values({ id, role: "admin", email, name, passwordHash: await hashPassword(PASSWORD), teamRights: rights });
  const c = client({ ip: nextIp() });
  const { secret } = ok(await c("POST", "/api/auth/login", { email, password: PASSWORD }), "connexion de l'équipe").data;
  ok(await c("POST", "/api/auth/2fa", { code: totpCode(secret, totpStep(Date.now())), secret }), "double authentification activée");
  return Object.assign(c, { id, email, displayName: name, totpSecret: secret as string });
}

export const state = async (c: Client) => ok(await c("GET", "/api/state"), "état").data;
/**
 * Clip vu par l'équipe, demandé par son identifiant (GET /api/admin/clips?ids=…) : l'état ne lui envoie plus tous les
 * clips (audit final, constat C3). undefined s'il n'existe pas.
 */
export const teamClip = async (team: Client, id: string) => ok(await team("GET", `/api/admin/clips?ids=${encodeURIComponent(id)}`), "clip de l'équipe").data.items[0];
/** Clip reçu par une agence, demandé par son identifiant (GET /api/agency/clips?ids=…) : son état n'en a que les compteurs. */
export const agencyClip = async (agency: Client, id: string) => ok(await agency("GET", `/api/agency/clips?ids=${encodeURIComponent(id)}`), "clip reçu par l'agence").data.items[0];

/**
 * Opération d'un compte vue par l'équipe (retrait, recharge), par sa référence ou la première de sa liste (les demandes en
 * cours d'abord, puis les plus récentes) : demandée par page (GET /api/admin/transactions), l'état de l'équipe n'envoyant
 * que les opérations en cours (audit final, constat C3).
 */
export async function txOf(team: Actor, userId: string, type: string, ref?: string) {
  const page = ok(await team("GET", `/api/admin/transactions?type=${type}&user=${encodeURIComponent(userId)}`), "opérations du compte").data;
  const t = page.items.find((x: { userId: string; type: string; ref: string }) => x.userId === userId && x.type === type && (!ref || x.ref === ref));
  assert.ok(t, `opération ${type} introuvable`);
  return t as { id: string; ref: string; amount: number; fee: number; status: string; firstWithdrawal?: boolean };
}

/** Crédit d'agence : virement annoncé par l'agence, confirmé par l'équipe avec le montant affiché. */
export async function fund(agency: Actor, team: Actor, amount: number) {
  const r = ok(await agency("POST", "/api/credit", { amount, method: "virement bancaire" }), "recharge annoncée");
  const t = await txOf(team, agency.id, "recharge", r.data.ref);
  ok(await team("POST", `/api/transactions/${t.id}/review`, { approve: true, expectedAmount: amount }), "recharge confirmée");
}

export type CampaignInput = { title?: string; rate?: number; budget?: number; minPayout?: number; maxPayout?: number; capScope?: "clip" | "platform"; platforms?: string[] };
export const campaignBody = (o: CampaignInput = {}) => ({
  title: o.title ?? `Campagne ${++n}`, category: "Sport", rate: o.rate ?? 200, budget: o.budget ?? 100_000, minPayout: o.minPayout ?? 0,
  maxPayout: o.maxPayout ?? 20_000, capScope: o.capScope, platforms: o.platforms ?? ["TikTok", "Instagram", "YouTube", "Facebook"], rules: [],
});

/** Campagne créée par l'agence (en attente), approuvée par l'équipe : budget + commission débités (crédit rechargé avant). */
export async function liveCampaign(agency: Actor, team: Actor, o: CampaignInput = {}) {
  const body = campaignBody(o);
  const cost = body.budget + Math.round((body.budget * 15) / 100);
  await fund(agency, team, cost);
  const { id } = ok(await agency("POST", "/api/campaigns", body), "campagne créée").data;
  ok(await team("PATCH", `/api/campaigns/${id}`, { status: "Active", expectedCost: cost }), "campagne approuvée");
  return id as string;
}

/** Clipper inscrit, avec ses comptes vérifiés (mode simulé) sur les plateformes demandées. */
export async function verifiedClipper(platforms: string[] = ["TikTok", "Instagram"], opts: { ref?: string; email?: string } = {}) {
  const c = await signup("clipper", opts);
  const handles: Record<string, string> = {};
  for (const platform of platforms) {
    const handle = `compte${n}${platform.toLowerCase()}`;
    const r = ok(await c("POST", "/api/social", { platform, handle }), `compte ${platform} ajouté`);
    ok(await c("POST", `/api/social/${r.data.id}/verify`), `compte ${platform} vérifié`);
    handles[platform] = handle;
  }
  return Object.assign(c, { handles });
}

let video = 0;
/** Lien d'une nouvelle vidéo du compte vérifié du clipper sur la plateforme (identifiant de 19 chiffres, jamais le même). */
export function videoUrl(clipper: { handles: Record<string, string> }, platform: string) {
  const id = `7351${String(++video).padStart(15, "0")}`;
  const handle = clipper.handles[platform];
  switch (platform) {
    case "TikTok": return `https://www.tiktok.com/@${handle}/video/${id}`;
    case "Instagram": return `https://www.instagram.com/reel/C${id.slice(-10)}/`;
    case "YouTube": return `https://www.youtube.com/shorts/${id.slice(-11)}`;
    default: return `https://www.facebook.com/${handle}/videos/${id}`;
  }
}

/** Clip envoyé par les routes : un lien par plateforme. Renvoie les identifiants des liens enregistrés. */
export async function submitClip(clipper: Actor & { handles: Record<string, string> }, campaignId: string, platforms: string[]) {
  ok(await clipper("POST", `/api/campaigns/${campaignId}/membership`, { joined: true }), "campagne rejointe");
  const r = ok(await clipper("POST", "/api/clips", { campaignId, title: `Clip ${++n}`, links: platforms.map((platform) => ({ platform, url: videoUrl(clipper, platform) })) }), "clip envoyé");
  return r.data.ids as string[];
}
