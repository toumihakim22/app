// Tests automatiques du staging (action « tester » de .github/workflows/staging.yml, commande « tester » de
// scripts/staging.mts) : vrais parcours sur l'adresse publique du staging, avec sa base (Neon), ses emails (Resend, vers la
// boîte unique du staging) et Chargily en mode test seulement. Aucun argent réel : la recharge est un virement annoncé
// puis confirmé par le compte d'équipe de test, et le paiement en ligne s'arrête à la page de paiement de test de Chargily.
//
// Dans la base du staging, le testeur ne fait que deux choses en direct :
// - il lit l'empreinte d'un code envoyé par email (table email_codes : inscription, mot de passe oublié, invitation dans
//   l'équipe) et retrouve le code avec la clé des codes du staging, dérivée de son CRON_SECRET comme sur le site
//   (lib/server/codes.ts) : c'est le code arrivé dans la boîte ;
// - il crée ou remet à jour son propre compte d'équipe (TEST_TEAM_EMAIL, accès complet, mot de passe dérivé du jeton
//   Vercel) et lit sa clé de double authentification (table two_factor) ; sur un staging où elle est facultative
//   (ADMIN_2FA_OPTIONAL), il retire puis remet la clé de ce compte pour essayer les deux connexions. Le compte
//   administrateur de STAGING_ENV n'est jamais touché.
// Tout le reste passe par l'API du site, comme dans un navigateur. Les comptes, campagnes et opérations de test restent
// dans la base du staging (rien n'est supprimé) ; le membre de l'équipe invité par un essai y reste suspendu.
//
// Connexion par Google et Discord : il faudrait une vraie personne pour se connecter chez eux, donc le testeur s'arrête au
// départ vers le fournisseur (bouton proposé selon les identifiants du staging, adresse de la page d'autorisation, cookie
// du parcours, retour refusé sans le bon état). La vérification des clippers est suivie de bout en bout avec le clipper de
// l'essai et le compte d'équipe de test ; le justificatif envoyé est une image d'un pixel.
//
// Le dépôt est public, ses journaux aussi : aucun résultat ne cite un mot de passe, un code, une clé ou une adresse
// autre que les adresses de test (@example.com).
import { createHmac, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import * as schema from "../lib/server/db/schema";
import { codeKey, hashCode } from "../lib/server/codes";
import { newId } from "../lib/server/ids";
import { hashPassword } from "../lib/server/password";
import { fundingCost } from "../lib/server/rules";
import { newTotpSecret, totpCode, totpStep, TOTP_PERIOD } from "../lib/server/totp";
import type { openDb } from "./db";
import { stagingAdmin2faOptional, stagingCronSecret, stagingEmailBox, type StagingEnv } from "./staging";

/** Compte d'équipe propre aux tests automatiques (rôle admin, double authentification gérée par le testeur). */
export const TEST_TEAM_EMAIL = "loop-test-equipe@example.com";

export type TesterDb = Awaited<ReturnType<typeof openDb>>["db"];
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Mot de passe stable d'un compte de test, dérivé d'un secret du staging : jamais écrit nulle part. */
export function testerPassword(env: StagingEnv, label: string): string {
  const secret = env.VERCEL_TOKEN || stagingCronSecret(env);
  return `Test-${createHmac("sha256", secret).update(`loop-staging:tester:${label}`).digest("hex").slice(0, 24)}-9`;
}

/** Code à 6 chiffres dont l'empreinte est en base, retrouvé avec la clé des codes (un million d'essais au plus). */
export function codeFromHash(email: string, purpose: string, hash: string, key: Buffer): string | null {
  for (let n = 0; n < 1_000_000; n++) {
    const code = String(n).padStart(6, "0");
    if (hashCode(email, purpose, code, key) === hash) return code;
  }
  return null;
}

/**
 * Réponse d'un appel de l'API : statut, corps JSON (null s'il n'en est pas), type et début du corps, cookies posés, et
 * adresse d'une redirection (location ; les redirections ne sont jamais suivies).
 */
export type ApiReply = { status: number; data: Record<string, unknown> | null; type: string; head: string; cookies: string[]; location: string };

/**
 * Session d'un navigateur : ses cookies, et l'en-tête Origin du site sur chaque requête qui modifie des données (comme un
 * navigateur sur le site ; la protection CSRF de lib/server/http.ts l'exige).
 */
export class ApiSession {
  readonly cookies = new Map<string, string>();
  constructor(private readonly base: string, private readonly fetchImpl: FetchLike = fetch) {}

  async call(method: string, path: string, payload?: unknown, extra: Record<string, string> = {}, timeoutMs = 60_000): Promise<ApiReply> {
    const origin = new URL(this.base).origin;
    const headers: Record<string, string> = { accept: "application/json", "user-agent": "loop-staging-tester" };
    if (method !== "GET" && method !== "HEAD") headers.origin = origin;
    if (payload !== undefined) headers["content-type"] = "application/json";
    Object.assign(headers, extra);
    for (const [name, value] of Object.entries(headers)) if (value === "") delete headers[name];
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    const res = await this.fetchImpl(`${origin}${path}`, {
      method, headers, redirect: "manual", body: payload === undefined ? undefined : JSON.stringify(payload), signal: AbortSignal.timeout(timeoutMs),
    });
    const cookies = res.headers.getSetCookie();
    for (const line of cookies) {
      const [pair] = line.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at).trim(), value = pair.slice(at + 1).trim();
      // Cookie effacé par le serveur (valeur vide, Max-Age=0 ou date passée).
      if (!value || /;\s*max-age=0/i.test(line) || /;\s*expires=Thu, 01 Jan 1970/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const text = await res.text();
    let data: Record<string, unknown> | null = null;
    try {
      const parsed: unknown = JSON.parse(text);
      data = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    } catch {
      data = null;
    }
    return { status: res.status, data, type: res.headers.get("content-type") ?? "", head: text.slice(0, 5), cookies, location: res.headers.get("location") ?? "" };
  }
}

export type TestStatus = "ok" | "echec" | "attention" | "non-teste";
export type TestResult = { section: string; status: TestStatus; label: string };

/** Échec d'un contrôle : ce qui était attendu et ce qui est arrivé (jamais une valeur secrète). */
class Failure extends Error {}
const expect = (condition: unknown, detail: string): void => {
  if (!condition) throw new Failure(detail);
};
/** Statut attendu, sinon échec avec le statut et le message d'erreur de l'API. */
const expectStatus = (reply: ApiReply, status: number | number[], what: string) => {
  const wanted = [status].flat();
  if (!wanted.includes(reply.status)) {
    const error = typeof reply.data?.error === "string" ? ` (« ${reply.data.error.slice(0, 160)} »)` : "";
    throw new Failure(`${what} : réponse ${reply.status}${error} au lieu de ${wanted.join(" ou ")}`);
  }
};
const errorText = (reply: ApiReply) => (typeof reply.data?.error === "string" ? reply.data.error : "");

type Me = {
  id?: string; role?: string; credit?: number; joinedCampaigns?: string[];
  // Clipper : examen de son profil par l'équipe (statut, motif ou demande, badge, historique) et portefeuille.
  verification?: string; verificationNote?: string | null; verified?: boolean;
  verificationHistory?: { kind?: string; status?: string; files?: string[] }[];
  earned?: number; pending?: number; available?: number; withdrawing?: number; withdrawn?: number;
};
type CampaignView = { id: string; status: string; budget: number; commissionRate: number; reserved: number };
type TransactionView = { id: string; ref: string; status: string; amount: number };
const meOf = (reply: ApiReply): Me | null => (reply.data?.me as Me | undefined) ?? null;
const listOf = <T>(reply: ApiReply, key: string): T[] => (Array.isArray(reply.data?.[key]) ? (reply.data![key] as T[]) : []);

export type TesterContext = {
  /** Adresse du staging (https://…, ou un serveur local pour l'essai). */
  base: string;
  env: StagingEnv;
  db: TesterDb;
  fetchImpl?: FetchLike;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Ligne de progression (journal du workflow). */
  log?: (line: string) => void;
};

export const SECTIONS = [
  "Inscription et connexion", "Connexion Google et Discord", "Rôles (Clipper, Annonceur, Admin)", "Équipe (droits limités)",
  "Vérification des clippers", "Campagnes", "Clips", "Suivi des vues", "Gains et argent", "Paiement en ligne (Chargily, test)", "E-mails",
  "Permissions et sécurité",
] as const;

/** Justificatif envoyé par le clipper de l'essai : une image PNG d'un pixel. */
const TEST_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
type Section = (typeof SECTIONS)[number];

/**
 * Parcours du staging, dans l'ordre : inscriptions (clipper et annonceur, code reçu par email), connexions, départ vers
 * Google et Discord, compte d'équipe avec double authentification, droits de chaque rôle, profil du nouveau clipper en
 * attente d'examen et demande d'informations de l'équipe, membre de l'équipe invité avec des droits limités (code de
 * l'email d'invitation, droits, suspension), protection CSRF, recharge par virement confirmée, campagne approuvée puis
 * terminée (budget rendu), adhésion du clipper avant la validation de son profil, clip refusé sans compte vérifié,
 * réponse du clipper avec un justificatif puis refus et vérification de son profil, relevé des vues, cohérence de
 * l'argent (anomalies du tableau financier, portefeuille du clipper), paiement en ligne de test, mot de passe oublié, et
 * en dernier le blocage des essais de mot de passe (qui bloque le compte clipper de test 15 minutes).
 */
export async function runStagingTests(ctx: TesterContext): Promise<TestResult[]> {
  const { env, db } = ctx;
  const fetchImpl = ctx.fetchImpl ?? fetch;
  const now = ctx.now ?? Date.now;
  const sleep = ctx.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const log = ctx.log ?? (() => {});
  const results: TestResult[] = [];
  const add = (section: Section, status: TestStatus, label: string) => {
    results.push({ section, status, label });
    log(`${{ ok: "✅", echec: "❌", attention: "⚠️", "non-teste": "⏭️" }[status]} [${section}] ${label}`);
  };
  const skip = (section: Section, label: string, why = "étape précédente en échec") => add(section, "non-teste", `${label} : non testé (${why})`);
  /** Un contrôle : réussi, ou en échec avec la raison ; une erreur inattendue (réseau…) compte comme un échec. */
  const check = async <T>(section: Section, label: string, fn: () => Promise<T>): Promise<T | null> => {
    try {
      const value = await fn();
      add(section, "ok", label);
      return value;
    } catch (err) {
      add(section, "echec", `${label} : ${err instanceof Failure ? err.message : `erreur ${(err as Error).name} ${(err as Error).message}`.slice(0, 200)}`);
      return null;
    }
  };

  const session = () => new ApiSession(ctx.base, fetchImpl);
  const run = now().toString(36);
  const key = codeKey({ CRON_SECRET: stagingCronSecret(env), CODE_SECRET: env.CODE_SECRET });
  const box = stagingEmailBox(env);
  log(`Essai ${run} sur ${new URL(ctx.base).origin}`);

  /** Code du dernier email envoyé à cette adresse (inscription ou mot de passe oublié). */
  const codeOf = async (email: string, purpose: "signup" | "reset") => {
    const E = schema.emailCodes;
    const [row] = await db.select({ codeHash: E.codeHash }).from(E).where(and(eq(E.email, email), eq(E.purpose, purpose)));
    expect(row, `aucun code « ${purpose} » en base pour cette adresse`);
    const code = codeFromHash(email, purpose, row!.codeHash, key);
    expect(code, "code introuvable avec la clé du staging (CRON_SECRET ou CODE_SECRET différents de ceux du site ?)");
    return code!;
  };

  let emailsSent = 0;
  const signup = async (role: "clipper" | "agence", email: string, password: string, name: string) => {
    const s = session();
    const reply = await s.call("POST", "/api/auth/signup", { role, name, contact: role === "agence" ? "Tests automatiques" : undefined, email, country: "Algérie", password, terms: true, adult: true, locale: "fr" });
    expectStatus(reply, 200, "inscription");
    emailsSent++;
    // Fin de la minute pendant laquelle cette boîte ne reçoit pas d'autre code (limite codeResend).
    const sentAt = now();
    const verified = await s.call("POST", "/api/auth/verify", { email, code: await codeOf(email, "signup") });
    expectStatus(verified, 200, "code de l'email");
    return { s, cookies: verified.cookies, sentAt };
  };

  // ---------- Inscription et connexion ----------
  const clipperEmail = `loop-test-clipper-${run}@example.com`, agencyEmail = `loop-test-annonceur-${run}@example.com`;
  const clipperPassword = `Clip-${randomBytes(12).toString("hex")}-1`, agencyPassword = `Annonce-${randomBytes(12).toString("hex")}-2`;
  let clipper: ApiSession | null = null, agency: ApiSession | null = null, sessionCookie: string | undefined;
  let clipperCodeAt = now();
  if (!box) {
    add("Inscription et connexion", "echec", "Inscription : pas de boîte unique du staging (EMAIL_REDIRECT_TO). Les codes partiraient vers les adresses de test, qui n'existent pas : ajoutez EMAIL_REDIRECT_TO=<votre adresse> à STAGING_ENV, ou utilisez l'expéditeur de test de Resend.");
  } else {
    const c = await check("Inscription et connexion", "Inscription d'un clipper avec le code reçu par email", () => signup("clipper", clipperEmail, clipperPassword, `Clipper de test ${run}`));
    clipper = c?.s ?? null;
    clipperCodeAt = c?.sentAt ?? now();
    sessionCookie = c?.cookies.find((line) => line.startsWith("cb_session="));
    agency = (await check("Inscription et connexion", "Inscription d'un annonceur avec le code reçu par email", () => signup("agence", agencyEmail, agencyPassword, `Annonceur de test ${run}`)))?.s ?? null;
  }
  if (clipper) {
    await check("Inscription et connexion", "Déconnexion, puis l'ancienne session ne vaut plus rien", async () => {
      const old = new Map(clipper!.cookies);
      expectStatus(await clipper!.call("POST", "/api/auth/logout"), 200, "déconnexion");
      const replay = session();
      for (const [name, value] of old) replay.cookies.set(name, value);
      const state = await replay.call("GET", "/api/state");
      expect(state.status === 200 && state.data?.user === null, "l'ancienne session ouvre encore le compte");
    });
    await check("Inscription et connexion", "Mauvais mot de passe refusé", async () => {
      const reply = await session().call("POST", "/api/auth/login", { email: clipperEmail, password: `${clipperPassword}x` });
      expectStatus(reply, 400, "connexion avec un mauvais mot de passe");
    });
    await check("Inscription et connexion", "Connexion par mot de passe", async () => {
      expectStatus(await clipper!.call("POST", "/api/auth/login", { email: clipperEmail, password: clipperPassword }), 200, "connexion");
      const me = meOf(await clipper!.call("GET", "/api/state"));
      expect(me?.role === "clipper", `rôle « ${me?.role} » au lieu de clipper`);
    });
  } else skip("Inscription et connexion", "Déconnexion et connexion");

  // ---------- Connexion Google et Discord ----------
  // Boutons proposés par le site (GET /api/state sans session : public.oauth) selon les identifiants du staging ;
  // départ vers la page d'autorisation du fournisseur (jamais suivi : il faudrait une vraie personne pour se connecter
  // chez lui) ; retour avec un autre état refusé avant tout échange avec le fournisseur. Les identifiants ne sont
  // jamais écrits.
  const OAUTH_SECTION = "Connexion Google et Discord";
  const siteOrigin = new URL(ctx.base).origin;
  const publicState = await session().call("GET", "/api/state").catch(() => null);
  const oauthList = (publicState?.data?.public as { oauth?: unknown } | undefined)?.oauth;
  const offered = Array.isArray(oauthList) ? oauthList.map(String) : null;
  if (!offered) add(OAUTH_SECTION, "echec", `Boutons de connexion : liste absente des données publiques de /api/state (réponse ${publicState?.status ?? "réseau"})`);
  for (const [provider, label, host] of [["google", "Google", "accounts.google.com"], ["discord", "Discord", "discord.com"]] as const) {
    const KEY = provider.toUpperCase();
    const clientId = env[`${KEY}_CLIENT_ID`] && env[`${KEY}_CLIENT_SECRET`] ? env[`${KEY}_CLIENT_ID`] : "";
    const shown = offered?.includes(provider) ?? false;
    if (!clientId && !shown) {
      await check(OAUTH_SECTION, `${label} : sans identifiants, bouton masqué et départ refusé proprement (retour à la page de connexion)`, async () => {
        const start = await session().call("GET", `/api/auth/oauth/${provider}?mode=signup&role=clipper`);
        expectStatus(start, 303, "départ sans identifiants");
        expect(start.location.includes("/espace?oauth_error=config"), "pas de retour à la page de connexion avec le message « Ce mode de connexion n'est pas disponible » (oauth_error=config)");
      });
      add(OAUTH_SECTION, "non-teste", `${label} : connexion non testée (${KEY}_CLIENT_ID et ${KEY}_CLIENT_SECRET absents des secrets du staging : identifiants à créer, voir le README)`);
      continue;
    }
    if (!shown) {
      add(OAUTH_SECTION, "echec", `${label} : identifiants dans les secrets du staging, mais bouton absent du site (staging à redéployer après leur ajout)`);
      continue;
    }
    if (!clientId) add(OAUTH_SECTION, "attention", `${label} : bouton proposé alors que ses identifiants ne sont pas dans les secrets du staging (posés directement sur Vercel ?) : identifiant client non contrôlé`);
    const started = await check(OAUTH_SECTION, `${label} : bouton proposé ; départ vers ${host} avec l'identifiant du staging, l'adresse de retour, l'état et PKCE (S256)${provider === "google" ? ", le nonce et le choix du compte" : ""} ; cookie du parcours HttpOnly, Secure, SameSite=Lax`, async () => {
      const s = session();
      const start = await s.call("GET", `/api/auth/oauth/${provider}?mode=signup&role=clipper`);
      expectStatus(start, 302, "départ");
      let to: URL;
      try {
        to = new URL(start.location);
      } catch {
        throw new Failure("adresse de la page d'autorisation illisible");
      }
      const q = to.searchParams;
      expect(to.protocol === "https:" && to.hostname === host, `départ vers ${to.hostname} au lieu de ${host}`);
      if (clientId) expect(q.get("client_id") === clientId, `identifiant client différent de ${KEY}_CLIENT_ID`);
      const back = `${siteOrigin}/api/auth/oauth/${provider}/callback`;
      expect(q.get("redirect_uri") === back, `adresse de retour « ${q.get("redirect_uri")} » au lieu de « ${back} » (APP_URL du staging ?)`);
      expect(q.get("response_type") === "code", "response_type différent de code");
      expect((q.get("state") ?? "").length >= 32, "état absent ou trop court");
      expect(q.get("code_challenge_method") === "S256" && /^[\w-]{43}$/.test(q.get("code_challenge") ?? ""), "PKCE (S256) absent");
      if (provider === "google") expect((q.get("nonce") ?? "").length >= 32 && q.get("prompt") === "select_account", "nonce ou choix du compte absent");
      else expect(!q.has("nonce") && !q.has("prompt"), "nonce ou prompt envoyé à Discord");
      const cookie = start.cookies.find((line) => line.startsWith("cb_oauth="));
      expect(cookie, "cookie du parcours (cb_oauth) absent");
      for (const flag of [/;\s*httponly/i, /;\s*secure/i, /;\s*samesite=lax/i, /;\s*path=\/api\/auth\/oauth/i]) expect(flag.test(cookie!), `attribut absent du cookie du parcours : ${flag.source.replace(/^;\\s\*/, "")}`);
      return s;
    });
    if (started) {
      await check(OAUTH_SECTION, `${label} : retour avec un autre état refusé avant tout échange avec ${label}, cookie du parcours effacé`, async () => {
        const back = await started.call("GET", `/api/auth/oauth/${provider}/callback?code=essai-du-staging&state=${"x".repeat(43)}`);
        expectStatus(back, 303, "retour avec un autre état");
        expect(back.location.includes("/espace?oauth_error=state"), "retour pas refusé avec le message « La connexion a expiré, réessayez » (oauth_error=state)");
        expect(!started.cookies.has("cb_oauth"), "cookie du parcours pas effacé");
        expect(!started.cookies.has("cb_session"), "session ouverte par un retour refusé");
      });
    }
    add(OAUTH_SECTION, "non-teste", `${label} : inscription et connexion réelles non testées ici (la page de ${label} demande une vraie personne : essai à faire depuis un téléphone et un ordinateur, voir le rapport)`);
  }

  // ---------- Compte d'équipe (Admin) ----------
  let team: ApiSession | null = null;
  const teamPassword = testerPassword(env, "equipe");
  const teamId = await check("Rôles (Clipper, Annonceur, Admin)", "Compte d'équipe de test prêt dans la base du staging", async () => {
    const U = schema.users;
    const [row] = await db.select({ id: U.id }).from(U).where(eq(U.email, TEST_TEAM_EMAIL));
    const passwordHash = await hashPassword(teamPassword);
    if (row) {
      // Accès complet (teamRights null) : c'est ce compte qui invite le membre de test et change ses droits.
      await db.update(U).set({ passwordHash, status: "Actif", role: "admin", teamRights: null }).where(eq(U.id, row.id));
      return row.id;
    }
    const id = newId();
    await db.insert(U).values({ id, role: "admin", email: TEST_TEAM_EMAIL, name: "Équipe de test automatique", passwordHash });
    return id;
  });
  // Double authentification facultative sur ce staging (règle du déploiement, stagingAdmin2faOptional) : sans clé
  // activée, le mot de passe seul ouvre l'espace de l'équipe ; la clé remise ensuite, le code est demandé ci-dessous.
  if (teamId && stagingAdmin2faOptional(env)) {
    await check("Rôles (Clipper, Annonceur, Admin)", "Connexion de l'équipe sans double authentification activée : mot de passe seul (facultative sur le staging)", async () => {
      const T = schema.twoFactor;
      await db.delete(T).where(eq(T.userId, teamId));
      try {
        const s = session();
        const login = await s.call("POST", "/api/auth/login", { email: TEST_TEAM_EMAIL, password: teamPassword });
        expectStatus(login, 200, "mot de passe de l'équipe");
        expect(login.data?.twoFactor === undefined, `étape « ${String(login.data?.twoFactor)} » demandée alors que la double authentification est facultative sur ce staging (ADMIN_2FA_OPTIONAL : site déployé avant ce réglage ?)`);
        expectStatus(await s.call("GET", "/api/admin/users"), 200, "API de l'équipe avec le mot de passe seul");
        expectStatus(await s.call("POST", "/api/auth/logout"), 200, "déconnexion");
      } finally {
        await db.insert(T).values({ userId: teamId, secret: newTotpSecret(), lastStep: 0 }).onConflictDoNothing();
      }
    });
  }
  if (teamId) {
    team = await check("Rôles (Clipper, Annonceur, Admin)", "Connexion de l'équipe avec la double authentification", async () => {
      const s = session();
      const login = await s.call("POST", "/api/auth/login", { email: TEST_TEAM_EMAIL, password: teamPassword });
      expectStatus(login, 200, "mot de passe de l'équipe");
      const step = login.data?.twoFactor;
      expect(step === "setup" || step === "code", "la connexion de l'équipe ne demande pas de double authentification");
      // Session en attente du code : rien de l'équipe n'est encore permis.
      expectStatus(await s.call("GET", "/api/admin/users"), 401, "API de l'équipe avant le code");
      let secret: string, lastStep = 0;
      if (step === "setup") secret = String(login.data?.secret ?? "");
      else {
        const [row] = await db.select().from(schema.twoFactor).where(eq(schema.twoFactor.userId, teamId));
        expect(row, "clé de double authentification absente de la base");
        secret = row!.secret;
        lastStep = row!.lastStep;
      }
      // Mauvais code refusé.
      const valid = new Set([-1, 0, 1].map((d) => totpCode(secret, totpStep(now()) + d)));
      const wrong = ["123456", "654321", "111111", "222222"].find((c) => !valid.has(c))!;
      expectStatus(await s.call("POST", "/api/auth/2fa", { code: wrong, ...(step === "setup" ? { secret } : {}) }), 400, "mauvais code de double authentification");
      // Un code ne sert qu'une fois : après un essai récent, attendre le pas suivant.
      let target = Math.max(totpStep(now()), lastStep + 1);
      if (target > totpStep(now()) + 1) {
        await sleep((target - 1) * TOTP_PERIOD * 1000 - now() + 1_000);
        target = Math.max(totpStep(now()), lastStep + 1);
      }
      expectStatus(await s.call("POST", "/api/auth/2fa", { code: totpCode(secret, target), ...(step === "setup" ? { secret } : {}) }), 200, "code de double authentification");
      expectStatus(await s.call("GET", "/api/admin/users"), 200, "API de l'équipe après le code");
      return s;
    });
  } else skip("Rôles (Clipper, Annonceur, Admin)", "Connexion de l'équipe");

  // ---------- Droits de chaque rôle ----------
  await check("Rôles (Clipper, Annonceur, Admin)", "Sans session : API privées refusées (401)", async () => {
    const s = session();
    for (const [method, path] of [["GET", "/api/admin/users"], ["POST", "/api/campaigns"], ["POST", "/api/credit"], ["POST", "/api/clips"]] as const) {
      expectStatus(await s.call(method, path, method === "POST" ? {} : undefined), 401, `${method} ${path}`);
    }
  });
  if (clipper) {
    await check("Rôles (Clipper, Annonceur, Admin)", "Clipper : API de l'équipe et des annonceurs refusées (403)", async () => {
      for (const [method, path] of [["GET", "/api/admin/users"], ["GET", "/api/admin/finance"], ["POST", "/api/campaigns"], ["POST", "/api/credit"]] as const) {
        expectStatus(await clipper!.call(method, path, method === "POST" ? {} : undefined), 403, `${method} ${path}`);
      }
    });
  } else skip("Rôles (Clipper, Annonceur, Admin)", "Droits du clipper");
  if (agency) {
    await check("Rôles (Clipper, Annonceur, Admin)", "Annonceur : API de l'équipe et des clippers refusées (403)", async () => {
      const me = meOf(await agency!.call("GET", "/api/state"));
      expect(me?.role === "agence", `rôle « ${me?.role} » au lieu de agence`);
      for (const [method, path] of [["GET", "/api/admin/users"], ["POST", "/api/clips"], ["POST", "/api/social"], ["POST", "/api/withdrawals"]] as const) {
        expectStatus(await agency!.call(method, path, method === "POST" ? {} : undefined), 403, `${method} ${path}`);
      }
    });
  } else skip("Rôles (Clipper, Annonceur, Admin)", "Droits de l'annonceur");

  // ---------- Vérification des clippers (1/2) ----------
  // Le clipper de l'essai travaille pendant que l'équipe examine son profil : « en attente d'examen » dès l'inscription,
  // puis informations demandées par le compte d'équipe de test. Suite après les clips : adhésion à une campagne avant
  // toute validation (section Clips), réponse avec un justificatif, refus avec motif sans rien bloquer, vérification.
  const REVIEW_SECTION = "Vérification des clippers";
  const REVIEW_INFO = "Ajoutez une capture de l'accueil de votre chaîne (essai automatique du staging).";
  const REVIEW_REASON = "Capture illisible (essai automatique du staging).";
  let clipperId = "", infoAsked = false;
  const reviewUrl = () => `/api/admin/clippers/${encodeURIComponent(clipperId)}/verification`;
  if (clipper) {
    clipperId = (await check(REVIEW_SECTION, "Nouveau clipper : profil « En attente d'examen » dès l'inscription, espace et campagnes ouverts tout de suite", async () => {
      const state = await clipper!.call("GET", "/api/state");
      expectStatus(state, 200, "espace du clipper");
      const me = meOf(state);
      expect(me?.role === "clipper" && me.id, `rôle « ${me?.role} » au lieu de clipper`);
      expect(me!.verification === "pending", `statut « ${me!.verification} » au lieu de « en attente d'examen » (site déployé avant la vérification des clippers ?)`);
      expect(Array.isArray(state.data?.campaigns), "liste des campagnes absente de l'espace du clipper");
      return me!.id!;
    })) ?? "";
  } else skip(REVIEW_SECTION, "Statut du nouveau clipper");
  if (clipperId && team) {
    await check(REVIEW_SECTION, "Équipe : le clipper apparaît dans « En attente d'examen » (filtre et recherche), pas dans « Vérifié »", async () => {
      const q = encodeURIComponent(clipperEmail);
      const pending = await team!.call("GET", `/api/admin/users?role=clipper&verification=pending&q=${q}`);
      expectStatus(pending, 200, "liste des clippers en attente d'examen");
      expect(listOf<{ id: string }>(pending, "items").some((u) => u.id === clipperId), "clipper absent de la liste « En attente d'examen »");
      const verified = await team!.call("GET", `/api/admin/users?role=clipper&verification=verified&q=${q}`);
      expectStatus(verified, 200, "liste des clippers vérifiés");
      expect(!listOf<{ id: string }>(verified, "items").some((u) => u.id === clipperId), "clipper déjà dans la liste « Vérifié »");
    });
    infoAsked = !!(await check(REVIEW_SECTION, "Demande d'informations : refusée sans texte (400), puis profil « Informations complémentaires demandées » et clipper prévenu", async () => {
      expectStatus(await team!.call("POST", reviewUrl(), { status: "info" }), 400, "demande sans texte");
      expectStatus(await team!.call("POST", reviewUrl(), { status: "info", message: REVIEW_INFO }), 200, "demande d'informations");
      const state = await clipper!.call("GET", "/api/state");
      const me = meOf(state);
      expect(me?.verification === "info" && me.verificationNote === REVIEW_INFO, `statut « ${me?.verification} » au lieu de « informations demandées », ou demande absente`);
      expect(listOf<{ text?: string }>(state, "notifications").some((n) => n.text?.startsWith("L'équipe demande des informations")), "notification de la demande absente");
      return true;
    }));
  } else skip(REVIEW_SECTION, "Liste de l'équipe et demande d'informations", clipperId ? "connexion de l'équipe en échec" : undefined);

  // ---------- Équipe aux droits limités ----------
  // Le compte d'équipe de test (accès complet) invite un membre avec le seul domaine Clips ; le code de l'email
  // d'invitation est retrouvé comme les autres codes, le membre choisit son mot de passe (« Rejoindre l'équipe ») puis
  // l'API vérifie ses droits, leur changement, sa suspension et sa réactivation. Une adresse de test par essai ; le membre
  // reste suspendu à la fin (aucun compte d'équipe actif laissé derrière).
  const TEAM_SECTION = "Équipe (droits limités)";
  const memberEmail = `loop-test-membre-${run}@example.com`, memberPassword = `Membre-${randomBytes(12).toString("hex")}-3`;
  let memberId = "", member: ApiSession | null = null;
  if (team && box) {
    memberId = (await check(TEAM_SECTION, "Invitation d'un membre avec le seul domaine Clips, email envoyé", async () => {
      const reply = await team!.call("POST", "/api/admin/team", { name: `Membre de test ${run}`, email: memberEmail, rights: ["clips"], locale: "fr" });
      expectStatus(reply, 201, "invitation");
      expect(reply.data?.emailSent === true, "membre ajouté, mais l'email d'invitation n'est pas parti");
      emailsSent++;
      const id = String(reply.data?.id ?? "");
      const row = listOf<{ id: string; rights: unknown; invited: boolean; status: string }>(await team!.call("GET", "/api/admin/team"), "items").find((m) => m.id === id);
      expect(row, "membre absent de la liste de l'équipe");
      expect(row!.invited && row!.status === "Actif" && JSON.stringify(row!.rights) === '["clips"]', `liste de l'équipe : invité ${row!.invited}, statut ${row!.status}, droits ${JSON.stringify(row!.rights)}`);
      return id;
    })) ?? "";
  } else skip(TEAM_SECTION, "Invitation d'un membre", team ? "pas de boîte unique du staging" : "connexion de l'équipe en échec");
  if (memberId) {
    member = await check(TEAM_SECTION, "Le membre choisit son mot de passe avec le code de l'email et entre avec ses droits", async () => {
      const s = session();
      const reply = await s.call("POST", "/api/auth/reset", { email: memberEmail, code: await codeOf(memberEmail, "reset"), password: memberPassword });
      expectStatus(reply, 200, "page « Rejoindre l'équipe »");
      if (reply.data?.twoFactor === "setup") {
        // Double authentification obligatoire sur ce staging : activée avec la clé proposée, comme le ferait le membre.
        const secret = String(reply.data.secret ?? "");
        expectStatus(await s.call("POST", "/api/auth/2fa", { code: totpCode(secret, totpStep(now())), secret }), 200, "activation de la double authentification");
      } else expect(reply.data?.twoFactor === undefined, `étape « ${String(reply.data?.twoFactor)} » inattendue après le mot de passe`);
      const me = meOf(await s.call("GET", "/api/state")) as (Me & { teamRights?: unknown }) | null;
      expect(me?.role === "admin" && JSON.stringify(me.teamRights) === '["clips"]', `rôle « ${me?.role} », droits ${JSON.stringify(me?.teamRights)}`);
      return s;
    });
  } else skip(TEAM_SECTION, "Arrivée du membre invité");
  if (member) {
    await check(TEAM_SECTION, "Membre Clips : clips permis ; argent, comptes, vérification des clippers, journal et équipe refusés (403)", async () => {
      expectStatus(await member!.call("GET", "/api/admin/clips"), 200, "GET /api/admin/clips");
      const review = `/api/admin/clippers/${encodeURIComponent(clipperId || "inconnu")}/verification`;
      for (const path of ["/api/admin/finance", "/api/admin/users", review, "/api/admin/audit", "/api/admin/team"]) {
        expectStatus(await member!.call("GET", path), 403, `GET ${path === review ? "/api/admin/clippers/<id>/verification" : path}`);
      }
      expectStatus(await member!.call("POST", review, { status: "verified" }), 403, "décision sur un profil de clipper sans le domaine Comptes");
      const invite = await member!.call("POST", "/api/admin/team", { name: "Refus attendu", email: `loop-test-refus-${run}@example.com`, rights: ["clips"], locale: "fr" });
      expectStatus(invite, 403, "invitation par un membre aux droits limités");
    });
    await check(TEAM_SECTION, "Droits changés (Clips → Argent) : appliqués dès l'action suivante, sans reconnexion", async () => {
      expectStatus(await team!.call("PATCH", `/api/admin/team/${memberId}`, { rights: ["argent"] }), 200, "changement des droits");
      expectStatus(await member!.call("GET", "/api/admin/finance"), 200, "GET /api/admin/finance avec le domaine Argent");
      expectStatus(await member!.call("GET", "/api/admin/users"), 403, "GET /api/admin/users sans le domaine Comptes");
    });
    await check(TEAM_SECTION, "Suspension avec motif : session coupée et connexion refusée ; réactivation : connexion rendue", async () => {
      expectStatus(await team!.call("PATCH", `/api/admin/team/${memberId}`, { status: "Suspendu", reason: "Essai automatique du staging" }), 200, "suspension");
      const state = await member!.call("GET", "/api/state");
      expect(state.status === 200 && state.data?.user === null, "la session du membre suspendu ouvre encore son espace");
      expectStatus(await member!.call("GET", "/api/admin/finance"), 401, "API de l'équipe après la suspension");
      expectStatus(await session().call("POST", "/api/auth/login", { email: memberEmail, password: memberPassword }), 403, "connexion du membre suspendu");
      expectStatus(await team!.call("PATCH", `/api/admin/team/${memberId}`, { status: "Actif" }), 200, "réactivation");
      expectStatus(await session().call("POST", "/api/auth/login", { email: memberEmail, password: memberPassword }), 200, "connexion du membre réactivé");
    });
    await check(TEAM_SECTION, "Journal d'audit : invitation, droits, suspension et réactivation du membre", async () => {
      const page = await team!.call("GET", `/api/admin/audit?target=${encodeURIComponent(memberId)}`);
      expectStatus(page, 200, "journal d'audit");
      const actions = listOf<{ action: string }>(page, "items").map((a) => a.action);
      for (const action of ["equipe.invitation", "equipe.droits", "equipe.suspendu", "equipe.reactive"]) expect(actions.includes(action), `« ${action} » absent du journal`);
    });
  } else skip(TEAM_SECTION, "Droits, suspension et journal du membre");
  // Fin de l'essai : le membre de test reste suspendu, quoi qu'il soit arrivé avant.
  if (memberId && team) {
    const done = await team.call("PATCH", `/api/admin/team/${memberId}`, { status: "Suspendu", reason: "Fin de l'essai automatique du staging" }).catch(() => null);
    if (done?.status !== 200) add(TEAM_SECTION, "attention", `Membre de test pas suspendu à la fin de l'essai (réponse ${done?.status ?? "réseau"}) : le suspendre depuis Équipe`);
  }

  // ---------- Recharge, campagne et argent ----------
  let campaign: CampaignView | null = null, topUp = 0, rechargeId = "";
  if (agency && team) {
    const credited = await check("Gains et argent", "Recharge par virement annoncée puis confirmée par l'équipe (montant contrôlé)", async () => {
      const settings = ((await agency!.call("GET", "/api/state")).data?.settings ?? {}) as { minBudget?: number; commissionRate?: number };
      const budget = Math.max(50_000, settings.minBudget ?? 0);
      topUp = fundingCost(budget, settings.commissionRate ?? 15) + 2_500;
      const announced = await agency!.call("POST", "/api/credit", { amount: topUp, method: "virement bancaire" });
      expectStatus(announced, 201, "recharge annoncée");
      const tx = listOf<TransactionView>(await agency!.call("GET", "/api/state"), "transactions").find((t) => t.ref === announced.data?.ref);
      expect(tx && tx.status === "En cours", "recharge introuvable ou déjà traitée");
      // Montant différent de celui annoncé : refusé (l'équipe confirme ce qu'elle voit).
      expectStatus(await team!.call("POST", `/api/transactions/${tx!.id}/review`, { approve: true, expectedAmount: topUp - 1 }), 409, "confirmation avec un autre montant");
      expectStatus(await team!.call("POST", `/api/transactions/${tx!.id}/review`, { approve: true, expectedAmount: topUp }), 200, "confirmation de la recharge");
      const me = meOf(await agency!.call("GET", "/api/state"));
      expect(me?.credit === topUp, `crédit ${me?.credit} au lieu de ${topUp}`);
      rechargeId = tx!.id;
      return budget;
    });
    if (rechargeId) {
      await check("Permissions et sécurité", "Facture de la recharge : PDF pour l'annonceur, refusée à un autre compte", async () => {
        const own = await agency!.call("GET", `/api/transactions/${rechargeId}/document`);
        expectStatus(own, 200, "facture de l'annonceur");
        expect(own.type.startsWith("application/pdf") && own.head === "%PDF-", `type « ${own.type} » au lieu d'un PDF`);
        if (clipper) expectStatus(await clipper.call("GET", `/api/transactions/${rechargeId}/document`), [403, 404], "facture demandée par un clipper");
      });
    }
    if (credited) {
      campaign = await check("Campagnes", "Campagne créée par l'annonceur, en attente de l'équipe", async () => {
        const created = await agency!.call("POST", "/api/campaigns", {
          title: `Campagne de test ${run}`, category: "Test", rate: 100, budget: credited, minPayout: 0, maxPayout: 10_000,
          platforms: ["YouTube"], rules: ["Campagne créée par les tests automatiques du staging"],
        });
        expectStatus(created, 201, "création");
        const c = listOf<CampaignView>(await agency!.call("GET", "/api/state"), "campaigns").find((x) => x.id === created.data?.id);
        expect(c?.status === "En attente", `statut « ${c?.status} » au lieu de En attente`);
        return c!;
      });
    }
    if (campaign) {
      const cost = fundingCost(campaign.budget, campaign.commissionRate);
      const approved = await check("Campagnes", "Approbation par l'équipe : budget et commission prélevés une fois, montant contrôlé", async () => {
        expectStatus(await agency!.call("PATCH", `/api/campaigns/${campaign!.id}`, { status: "Active" }), 400, "approbation par l'annonceur lui-même");
        expectStatus(await team!.call("PATCH", `/api/campaigns/${campaign!.id}`, { status: "Active", expectedCost: cost - 1 }), 409, "approbation avec un autre montant");
        expectStatus(await team!.call("PATCH", `/api/campaigns/${campaign!.id}`, { status: "Active", expectedCost: cost }), 200, "approbation");
        const state = await agency!.call("GET", "/api/state");
        const c = listOf<CampaignView>(state, "campaigns").find((x) => x.id === campaign!.id);
        expect(c?.status === "Active" && c.reserved === cost, `campagne « ${c?.status} », réserve ${c?.reserved} au lieu de ${cost}`);
        expect(meOf(state)?.credit === topUp - cost, `crédit ${meOf(state)?.credit} au lieu de ${topUp - cost}`);
        return true;
      });
      if (approved && clipper) {
        await check("Campagnes", "Campagne visible par les clippers", async () => {
          const c = listOf<CampaignView>(await clipper!.call("GET", "/api/state"), "campaigns").find((x) => x.id === campaign!.id);
          expect(c?.status === "Active", "campagne absente de la liste du clipper");
        });
      }
    } else skip("Campagnes", "Approbation de la campagne");
  } else {
    skip("Gains et argent", "Recharge par virement");
    skip("Campagnes", "Création et approbation d'une campagne");
  }

  // ---------- Clips ----------
  if (clipper && campaign) {
    const clip = { campaignId: campaign.id, title: `Clip de test ${run}`, links: [{ platform: "YouTube", url: "https://www.youtube.com/watch?v=aaaaaaaaaaa" }] };
    await check("Clips", "Clip refusé avant d'avoir rejoint la campagne", async () => {
      const reply = await clipper!.call("POST", "/api/clips", clip);
      expectStatus(reply, 400, "clip sans adhésion");
      expect(errorText(reply).startsWith("Rejoignez la campagne"), `message « ${errorText(reply)} »`);
    });
    await check("Clips", "Adhésion à la campagne avant la validation du profil du clipper (sans attendre l'équipe)", async () => {
      const before = meOf(await clipper!.call("GET", "/api/state"))?.verification;
      expect(before !== "verified", "profil déjà vérifié : l'adhésion avant validation n'est plus montrée");
      expectStatus(await clipper!.call("POST", `/api/campaigns/${campaign!.id}/membership`, { joined: true }), 200, "adhésion");
      expect(meOf(await clipper!.call("GET", "/api/state"))?.joinedCampaigns?.includes(campaign!.id), "campagne absente des campagnes rejointes");
    });
    await check("Clips", env.YOUTUBE_API_KEY ? "Compte YouTube : vérification par l'API de YouTube (compte de test introuvable, refus attendu)" : "Compte YouTube : vérification refusée proprement sans clé YouTube (attendu)", async () => {
      const added = await clipper!.call("POST", "/api/social", { platform: "YouTube", handle: `loop-test-${run}` });
      expectStatus(added, 201, "ajout du compte");
      const verify = await clipper!.call("POST", `/api/social/${String(added.data?.id)}/verify`);
      if (env.YOUTUBE_API_KEY) {
        expect(verify.status !== 502, "l'API de YouTube a refusé la demande : clé YOUTUBE_API_KEY invalide ou API « YouTube Data API v3 » non activée");
        expectStatus(verify, 400, "vérification d'un compte inexistant");
      } else expectStatus(verify, 503, "vérification sans clé");
    });
    await check("Clips", "Clip refusé sans compte YouTube vérifié", async () => {
      const reply = await clipper!.call("POST", "/api/clips", clip);
      expectStatus(reply, 400, "clip sans compte vérifié");
      expect(errorText(reply).startsWith("Vérifiez d'abord votre compte YouTube"), `message « ${errorText(reply)} »`);
    });
    add("Clips", "non-teste", "Publication d'un vrai clip : non testé ici (il faut une vraie chaîne YouTube vérifiée : test à faire depuis le téléphone)");
  } else skip("Clips", "Envoi d'un clip");

  // ---------- Vérification des clippers (2/2) ----------
  let fileUrl = "";
  if (infoAsked) {
    fileUrl = (await check(REVIEW_SECTION, "Réponse du clipper avec un justificatif (image) : trop courte refusée (400), puis profil de nouveau « En attente d'examen »", async () => {
      expectStatus(await clipper!.call("POST", "/api/me/verification", { message: "Court" }), 400, "réponse trop courte");
      expectStatus(await clipper!.call("POST", "/api/me/verification", { message: "Voici la capture demandée (essai automatique du staging).", files: [TEST_PNG] }), 200, "réponse");
      const me = meOf(await clipper!.call("GET", "/api/state"));
      expect(me?.verification === "pending", `statut « ${me?.verification} » au lieu de « en attente d'examen »`);
      const last = me?.verificationHistory?.at(-1);
      expect(last?.kind === "reponse" && last.files?.length === 1, "réponse ou justificatif absent de l'historique du clipper");
      return last!.files![0];
    })) ?? "";
  } else skip(REVIEW_SECTION, "Réponse du clipper avec un justificatif", "demande d'informations en échec");
  if (fileUrl) {
    await check(REVIEW_SECTION, "Justificatif privé : lisible par le clipper et l'équipe, introuvable (404) pour un annonceur et sans session", async () => {
      const own = await clipper!.call("GET", fileUrl);
      expectStatus(own, 200, "justificatif lu par le clipper");
      expect(own.type.startsWith("image/png"), `type « ${own.type} » au lieu d'une image PNG`);
      expectStatus(await team!.call("GET", fileUrl), 200, "justificatif lu par l'équipe");
      if (agency) expectStatus(await agency.call("GET", fileUrl), 404, "justificatif demandé par un annonceur");
      expectStatus(await session().call("GET", fileUrl), 404, "justificatif demandé sans session");
    });
  }
  if (clipperId) {
    await check(REVIEW_SECTION, "Décision sur un profil refusée sans session (401), au clipper lui-même et à un annonceur (403)", async () => {
      expectStatus(await session().call("POST", reviewUrl(), { status: "verified" }), 401, "décision sans session");
      expectStatus(await clipper!.call("POST", reviewUrl(), { status: "verified" }), 403, "décision du clipper sur son propre profil");
      if (agency) expectStatus(await agency.call("POST", reviewUrl(), { status: "verified" }), 403, "décision d'un annonceur");
      expect(meOf(await clipper!.call("GET", "/api/state"))?.verification !== "verified", "profil vérifié par une décision refusée");
    });
  }
  if (clipperId && team) {
    const refused = await check(REVIEW_SECTION, "Refus : sans motif refusé (400) ; avec motif, profil « Refusé », motif et notification au clipper", async () => {
      expectStatus(await team!.call("POST", reviewUrl(), { status: "reviewing" }), 200, "examen commencé");
      expectStatus(await team!.call("POST", reviewUrl(), { status: "rejected", message: " " }), 400, "refus sans motif");
      expectStatus(await team!.call("POST", reviewUrl(), { status: "rejected", message: REVIEW_REASON }), 200, "refus avec motif");
      const state = await clipper!.call("GET", "/api/state");
      const me = meOf(state);
      expect(me?.verification === "rejected" && me.verificationNote === REVIEW_REASON, `statut « ${me?.verification} » au lieu de « refusé », ou motif absent`);
      expect(listOf<{ text?: string }>(state, "notifications").some((n) => n.text?.startsWith("La vérification de votre profil a été refusée")), "notification du refus absente");
      return true;
    });
    if (refused) {
      await check(REVIEW_SECTION, "Profil refusé : le clipper garde son espace, sa campagne et son profil (aucun blocage automatique)", async () => {
        const state = await clipper!.call("GET", "/api/state");
        expectStatus(state, 200, "espace du clipper");
        if (campaign) {
          expect(meOf(state)?.joinedCampaigns?.includes(campaign.id), "campagne rejointe perdue après le refus");
          expectStatus(await clipper!.call("POST", `/api/campaigns/${campaign.id}/membership`, { favorite: true }), 200, "campagne mise en favori");
        }
        expectStatus(await clipper!.call("PATCH", "/api/me", { bio: "Compte de test automatique (profil refusé)" }), 200, "modification du profil");
      });
    }
    await check(REVIEW_SECTION, "Approbation : profil « Vérifié », badge du clipper et notification", async () => {
      expectStatus(await team!.call("POST", reviewUrl(), { status: "verified" }), 200, "vérification");
      const state = await clipper!.call("GET", "/api/state");
      const me = meOf(state);
      expect(me?.verification === "verified" && me.verified === true, `statut « ${me?.verification} », badge ${String(me?.verified)}`);
      expect(listOf<{ text?: string }>(state, "notifications").some((n) => n.text?.startsWith("Votre profil est vérifié")), "notification de la vérification absente");
    });
    await check(REVIEW_SECTION, "Historique et journal d'audit : demande d'informations, réponse, examen, refus et vérification, avec leur auteur", async () => {
      const review = await team!.call("GET", reviewUrl());
      expectStatus(review, 200, "fiche d'examen du clipper");
      const history = listOf<{ kind: string; status: string; authorName?: string | null }>(review, "history");
      const steps = history.map((h) => `${h.kind}:${h.status}`).join(" ");
      const wanted = "decision:info reponse:pending decision:reviewing decision:rejected decision:verified";
      expect(steps.endsWith(wanted), `historique « ${steps} » au lieu de « … ${wanted} »`);
      expect(history.filter((h) => h.kind === "decision").every((h) => h.authorName), "auteur d'une décision absent de l'historique");
      const page = await team!.call("GET", `/api/admin/audit?target=${encodeURIComponent(clipperId)}`);
      expectStatus(page, 200, "journal d'audit");
      const actions = listOf<{ action: string }>(page, "items").map((a) => a.action);
      for (const action of ["clipper.infos", "clipper.examen", "clipper.refuse", "clipper.verifie"]) expect(actions.includes(action), `« ${action} » absent du journal`);
    });
  } else skip(REVIEW_SECTION, "Décisions de l'équipe (refus, vérification) et journal", clipperId ? "connexion de l'équipe en échec" : undefined);

  // ---------- Suivi des vues ----------
  const cronSecret = stagingCronSecret(env);
  await check("Suivi des vues", "Relevé des vues : refusé sans le secret (401)", async () => {
    expectStatus(await session().call("GET", "/api/cron/views"), 401, "relevé sans secret");
  });
  await check("Suivi des vues", "Relevé des vues : accepté avec le secret de la tâche planifiée", async () => {
    const reply = await session().call("GET", "/api/cron/views", undefined, { authorization: `Bearer ${cronSecret}` }, 330_000);
    expectStatus(reply, 200, "relevé");
    expect(reply.data?.ok === true, "réponse sans ok: true");
  });
  const health = await session().call("GET", "/api/health");
  const views = String(health.data?.views ?? `réponse ${health.status}`);
  add("Suivi des vues", views === "ok" || views === "never" ? "ok" : "attention", `État du relevé des vues : ${views}`);

  // ---------- Fin de la campagne, cohérence de l'argent ----------
  if (campaign && team && agency) {
    await check("Gains et argent", "Campagne terminée par l'équipe : budget non dépensé rendu à l'annonceur", async () => {
      expectStatus(await team!.call("PATCH", `/api/campaigns/${campaign!.id}`, { status: "Terminée" }), 200, "fin de la campagne");
      const state = await agency!.call("GET", "/api/state");
      const c = listOf<CampaignView>(state, "campaigns").find((x) => x.id === campaign!.id);
      expect(c?.status === "Terminée", `statut « ${c?.status} »`);
      expect(meOf(state)?.credit === topUp, `crédit ${meOf(state)?.credit} au lieu de ${topUp} (budget et commission rendus, rien n'a été dépensé)`);
    });
  } else skip("Gains et argent", "Fin de campagne et remboursement");
  if (team) {
    await check("Gains et argent", "Registre de l'argent cohérent (crédits, réserves des campagnes, gains des clippers)", async () => {
      const reply = await team!.call("GET", "/api/admin/finance");
      expectStatus(reply, 200, "tableau financier");
      const anomalies = (Array.isArray(reply.data?.anomalies) ? reply.data!.anomalies : []) as { code: string; severity: string }[];
      const critical = anomalies.filter((a) => a.severity === "critique");
      // Codes seulement : les détails nomment des comptes du staging, et les journaux du dépôt sont publics.
      expect(!critical.length, `${critical.length} anomalie(s) critique(s) : ${[...new Set(critical.map((a) => a.code))].join(", ")} (détail : espace Admin, Finances)`);
      const attention = anomalies.filter((a) => a.severity === "attention");
      if (attention.length) add("Gains et argent", "attention", `Tableau financier : ${attention.length} point(s) à regarder (${[...new Set(attention.map((a) => a.code))].join(", ")})`);
    });
  } else skip("Gains et argent", "Cohérence du registre");
  if (clipper) {
    await check("Gains et argent", "Portefeuille du clipper : gains validés = en rétention + disponibles au retrait + retraits en cours + retraits versés", async () => {
      const me = meOf(await clipper!.call("GET", "/api/state"));
      const amounts = [me?.earned, me?.pending, me?.available, me?.withdrawing, me?.withdrawn];
      expect(amounts.every((n) => typeof n === "number" && Number.isFinite(n)), "montants du portefeuille absents (site déployé avant les quatre montants ?)");
      const [earned, pending, available, withdrawing, withdrawn] = amounts as number[];
      expect(earned === pending + available + withdrawing + withdrawn, `gains validés ${earned} au lieu de ${pending + available + withdrawing + withdrawn}`);
    });
  } else skip("Gains et argent", "Portefeuille du clipper");
  add("Gains et argent", "non-teste", "Gains d'un vrai clip (vues × tarif) : non testé ici (il faut un clip validé avec de vraies vues ; règles couvertes par les tests de la CI)");

  // ---------- Paiement en ligne (Chargily, mode test) ----------
  if (!env.CHARGILY_SECRET_KEY) skip("Paiement en ligne (Chargily, test)", "Page de paiement de test", "pas de clé Chargily de test dans STAGING_ENV");
  else if (agency) {
    await check("Paiement en ligne (Chargily, test)", "Page de paiement de test créée chez Chargily (aucune carte débitée)", async () => {
      const reply = await agency!.call("POST", "/api/credit/checkout", { amount: 10_000, method: "carte CIB" });
      expectStatus(reply, 201, "paiement en ligne");
      expect(reply.data?.simulated === false, "paiement simulé au lieu de Chargily");
      let host = "";
      try {
        host = new URL(String(reply.data?.checkoutUrl)).hostname;
      } catch {
        // Adresse illisible : refusée ci-dessous.
      }
      expect(/(^|\.)chargily\.(?:net|dz|com)$/.test(host), "la page de paiement n'est pas chez Chargily");
    });
  } else skip("Paiement en ligne (Chargily, test)", "Page de paiement de test");

  // ---------- Mot de passe oublié (un code par minute et par boîte : après celui de l'inscription) ----------
  let clipperCurrent = clipperPassword;
  if (clipper) {
    const wait = clipperCodeAt + 61_000 - now();
    if (wait > 0) {
      log(`Attente de ${Math.ceil(wait / 1000)} s : un code par minute et par boîte mail.`);
      await sleep(wait);
    }
    await check("Inscription et connexion", "Mot de passe oublié : code reçu par email, nouveau mot de passe, l'ancien ne marche plus", async () => {
      const s = session();
      expectStatus(await s.call("POST", "/api/auth/forgot", { email: clipperEmail, locale: "fr" }), 200, "demande du code");
      emailsSent++;
      const newPassword = `Nouveau-${randomBytes(12).toString("hex")}-3`;
      expectStatus(await s.call("POST", "/api/auth/reset", { email: clipperEmail, code: await codeOf(clipperEmail, "reset"), password: newPassword }), 200, "nouveau mot de passe");
      clipperCurrent = newPassword;
      expectStatus(await session().call("POST", "/api/auth/login", { email: clipperEmail, password: clipperPassword }), 400, "connexion avec l'ancien mot de passe");
      expectStatus(await session().call("POST", "/api/auth/login", { email: clipperEmail, password: newPassword }), 200, "connexion avec le nouveau mot de passe");
    });
    await check("Permissions et sécurité", "Mot de passe oublié d'une adresse inconnue : même réponse (aucun compte révélé)", async () => {
      const unknown = await session().call("POST", "/api/auth/forgot", { email: `loop-test-inconnu-${run}@example.com` });
      expectStatus(unknown, 200, "adresse inconnue");
      expect(JSON.stringify(unknown.data) === JSON.stringify({ ok: true }), "réponse différente de celle d'un compte inscrit");
    });
  } else skip("Inscription et connexion", "Mot de passe oublié");

  // ---------- E-mails ----------
  if (box) {
    add("E-mails", emailsSent ? "ok" : "echec", `${emailsSent} email(s) accepté(s) par Resend et envoyé(s) à la boîte unique du staging (codes d'inscription, d'invitation dans l'équipe et de mot de passe oublié) : à retrouver dans la boîte, objet « [Staging, pour loop-test-… ] »`);
  } else skip("E-mails", "Envoi des codes", "pas de boîte unique du staging");
  const healthEnd = await session().call("GET", "/api/health");
  add("E-mails", healthEnd.data?.email === "ok" ? "ok" : "echec", `État de l'envoi des emails : ${String(healthEnd.data?.email ?? `réponse ${healthEnd.status}`)}`);

  // ---------- Permissions et sécurité ----------
  if (sessionCookie) {
    await check("Permissions et sécurité", "Cookie de session : HttpOnly, Secure, SameSite=Lax", async () => {
      for (const flag of [/;\s*httponly/i, /;\s*secure/i, /;\s*samesite=lax/i]) expect(flag.test(sessionCookie!), `attribut absent : ${flag.source.replace(/^;\\s\*/, "")}`);
    });
  } else skip("Permissions et sécurité", "Cookie de session");
  if (clipper) {
    await check("Permissions et sécurité", "Requête venue d'un autre site refusée (CSRF), même avec une session", async () => {
      const s = session();
      expectStatus(await s.call("POST", "/api/auth/login", { email: clipperEmail, password: clipperCurrent }), 200, "connexion");
      expectStatus(await s.call("PATCH", "/api/me", { bio: "Compte de test automatique" }, { origin: "https://site-malveillant.example" }), 403, "origine d'un autre site");
      expectStatus(await s.call("PATCH", "/api/me", { bio: "Compte de test automatique" }, { origin: "", "sec-fetch-site": "cross-site" }), 403, "requête cross-site sans origine");
      expectStatus(await s.call("PATCH", "/api/me", { bio: "Compte de test automatique" }), 200, "même requête depuis le site");
    });
    // En dernier : bloque le compte clipper de test 15 minutes depuis cette adresse IP.
    await check("Permissions et sécurité", "Essais de mot de passe bloqués (429) après 10 échecs, même avec le bon mot de passe ensuite", async () => {
      const s = session();
      let blockedAt = 0;
      for (let attempt = 1; attempt <= 12 && !blockedAt; attempt++) {
        const reply = await s.call("POST", "/api/auth/login", { email: clipperEmail, password: `${clipperCurrent}-faux-${attempt}` });
        if (reply.status === 429) blockedAt = attempt;
        else expectStatus(reply, 400, `essai ${attempt}`);
      }
      expect(blockedAt, "toujours pas bloqué après 12 essais");
      expectStatus(await s.call("POST", "/api/auth/login", { email: clipperEmail, password: clipperCurrent }), 429, "bon mot de passe pendant le blocage");
    });
  } else skip("Permissions et sécurité", "CSRF et blocage des essais de mot de passe");
  return results;
}

/** Résumé Markdown (page de l'exécution du workflow) : un tableau par section, puis le total. */
export function testsSummary(results: TestResult[]): string {
  const mark = { ok: "✅", echec: "❌", attention: "⚠️", "non-teste": "⏭️" } as const;
  const count = (status: TestStatus) => results.filter((r) => r.status === status).length;
  const lines = [`### Tests du staging : ${count("ok")} réussis, ${count("echec")} en échec, ${count("attention")} à regarder, ${count("non-teste")} non testés`, ""];
  for (const section of SECTIONS) {
    const rows = results.filter((r) => r.section === section);
    if (!rows.length) continue;
    lines.push(`**${section}**`, "", ...rows.map((r) => `- ${mark[r.status]} ${r.label}`), "");
  }
  return lines.join("\n");
}
