// Staging : copie de test publique du site, séparée de la production (sa base, ses clés, Chargily en mode test seulement,
// jamais d'argent réel). Outils du workflow .github/workflows/staging.yml, lancés par scripts/staging.mts et testés par
// tests/staging.test.ts.
//
// Les clés arrivent dans un secret GitHub, STAGING_ENV : des lignes « CLÉ=valeur » saisies une fois dans les réglages
// du dépôt. Un secret GitHub ne se relit pas : les clés ajoutées plus tard (YouTube, Chargily, Google, Discord) peuvent
// arriver chacune dans son propre secret, sans retaper STAGING_ENV (withSeparateSecrets). Aucune valeur n'est jamais écrite dans un
// journal : seuls les noms des clés le sont.
//
// Sur Vercel, le staging est un projet à part (STAGING_PROJECT) dont chaque version est un déploiement de test
// (« preview ») : VERCEL_ENV y vaut « preview », jamais « production ». La clé de test de Chargily y est donc acceptée par
// lib/server/config.ts, qui la refuse sur un déploiement de production. L'adresse fixe (STAGING_DOMAIN) est un alias
// déplacé sur chaque nouveau déploiement ; sans STAGING_DOMAIN, c'est loop-staging-<nom court du compte Vercel>.vercel.app
// (resolveStagingDomain), car une adresse en .vercel.app appartient au premier compte qui la prend. Avant d'envoyer un
// secret au site (relevé des vues, tests automatiques), stagingAddressOwned vérifie que l'adresse mène à ce projet.
//
// Offres gratuites : le staging tient sur l'offre Hobby de Vercel. Ses déploiements sont construits sans la tâche
// planifiée de vercel.json (stagingVercelConfig) ; le relevé des vues est appelé par GitHub Actions
// (.github/workflows/staging-releve.yml, runStagingViews). Avec l'expéditeur de test de Resend (onboarding@resend.dev),
// tous les emails partent vers une seule boîte (EMAIL_REDIRECT_TO, voir appEnvFor).
//
// Double authentification de l'équipe : facultative sur le staging par défaut (ADMIN_2FA_OPTIONAL=1 envoyé au site,
// appEnvFor) ; ADMIN_2FA_OPTIONAL=0 dans STAGING_ENV la rend obligatoire, comme en production.
import { createHmac } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { productionConfigErrors } from "../lib/server/config";

/** Projet Vercel du staging (créé au premier déploiement s'il n'existe pas). */
export const STAGING_PROJECT = "loop-staging";
/**
 * Adresse publique du staging si STAGING_DOMAIN n'est pas donnée : propre au compte Vercel du jeton (son nom court). Une
 * adresse en .vercel.app appartient au premier compte qui la prend : « loop-staging.vercel.app » l'était déjà.
 */
export const defaultStagingDomain = (accountSlug: string) => `${STAGING_PROJECT}-${accountSlug.toLowerCase()}.vercel.app`;
/** Région des fonctions : Francfort, comme la base Neon conseillée. Si Vercel la refuse, région par défaut du compte. */
export const STAGING_REGION = "fra1";
/** Longueur minimale du mot de passe de la base : la base du staging est joignable depuis Internet. */
export const MIN_DB_PASSWORD = 12;

/** Clés sans lesquelles le staging ne peut pas être déployé. */
export const REQUIRED_KEYS = ["VERCEL_TOKEN", "DATABASE_URL", "RESEND_API_KEY", "EMAIL_FROM", "ADMIN_EMAIL", "ADMIN_PASSWORD"] as const;

/**
 * Clés lues par le site lui-même (envoyées à Vercel). Les autres restent dans GitHub Actions : jeton Vercel, compte de
 * l'équipe (créé par scripts/seed.mts), sauvegarde R2.
 */
export const APP_KEYS = [
  "DATABASE_URL", "RESEND_API_KEY", "EMAIL_FROM", "EMAIL_REDIRECT_TO", "ALERT_EMAIL", "ADMIN_2FA_OPTIONAL",
  "YOUTUBE_API_KEY", "INSTAGRAM_ACCESS_TOKEN", "INSTAGRAM_BUSINESS_ID", "FACEBOOK_ACCESS_TOKEN",
  "CHARGILY_SECRET_KEY",
  "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET",
  "APPLE_CLIENT_ID", "APPLE_TEAM_ID", "APPLE_KEY_ID", "APPLE_PRIVATE_KEY",
  "COMPANY_NAME", "COMPANY_ADDRESS", "COMPANY_TAX_ID",
] as const;

/** Clés propres au staging, jamais envoyées au site. */
const WORKFLOW_KEYS = [
  "VERCEL_TOKEN", "VERCEL_TEAM", "STAGING_DOMAIN", "ADMIN_EMAIL", "ADMIN_PASSWORD", "CRON_SECRET",
  "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "BACKUP_PASSPHRASE",
] as const;

export const KNOWN_KEYS: readonly string[] = [...new Set<string>([...REQUIRED_KEYS, ...APP_KEYS, ...WORKFLOW_KEYS])];

/** Clés dont la valeur ne doit jamais atteindre le navigateur (contrôle chercher-secrets). */
export const SECRET_KEYS = [
  "VERCEL_TOKEN", "DATABASE_URL", "RESEND_API_KEY", "ADMIN_PASSWORD", "CRON_SECRET",
  "YOUTUBE_API_KEY", "INSTAGRAM_ACCESS_TOKEN", "FACEBOOK_ACCESS_TOKEN", "CHARGILY_SECRET_KEY",
  "GOOGLE_CLIENT_SECRET", "DISCORD_CLIENT_SECRET", "APPLE_PRIVATE_KEY",
  "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "BACKUP_PASSPHRASE",
] as const;

export type StagingEnv = Record<string, string>;

/**
 * Lecture du texte de STAGING_ENV. Lignes vides et commentaires (#) ignorés, « export » accepté devant la clé, guillemets
 * autour de la valeur retirés, valeur vide comptée comme absente (le modèle de la phase 0 a des lignes « CLÉ= »).
 * Les problèmes ne citent jamais le contenu d'une ligne : une clé collée par erreur sans son nom y serait visible.
 */
export function parseStagingEnv(text: string): { env: StagingEnv; problems: string[]; unknown: string[] } {
  const env: StagingEnv = {};
  const problems: string[] = [];
  const unknown: string[] = [];
  const seen = new Set<string>();
  text.replace(/^﻿/, "").split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const at = line.indexOf("=");
    if (at < 0) {
      problems.push(`Ligne ${index + 1} : pas de signe « = » (format attendu : CLÉ=valeur).`);
      return;
    }
    const key = line.slice(0, at).trim().replace(/^export\s+/, "");
    if (!/^[A-Z][A-Z0-9_]*$/.test(key)) {
      problems.push(`Ligne ${index + 1} : nom de clé invalide (majuscules, chiffres et « _ » seulement).`);
      return;
    }
    if (seen.has(key)) {
      problems.push(`${key} apparaît deux fois : gardez une seule ligne.`);
      return;
    }
    seen.add(key);
    let value = line.slice(at + 1).trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) value = value.slice(1, -1);
    if (!KNOWN_KEYS.includes(key)) unknown.push(key);
    if (value) env[key] = value;
  });
  return { env, problems, unknown };
}

/**
 * Clés qu'on peut aussi donner chacune dans son propre secret GitHub, nommé STAGING_<clé> (separateSecretName) : un
 * secret GitHub ne se relit pas, et ajouter une ligne à STAGING_ENV obligerait à retaper toutes les autres valeurs. Ce
 * sont les clés des intégrations, ajoutées après la mise en place : YouTube, Chargily (mode test), connexion avec Google
 * et Discord. Le workflow passe ces secrets à lire-env (même liste dans .github/workflows/staging.yml, vérifiée par
 * tests/staging.test.ts) ; GitHub donne une valeur vide pour un secret qui n'existe pas.
 */
export const SEPARATE_KEYS = [
  "YOUTUBE_API_KEY", "CHARGILY_SECRET_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET",
] as const;

/** Nom du secret GitHub qui porte une seule clé : STAGING_YOUTUBE_API_KEY pour YOUTUBE_API_KEY. */
export const separateSecretName = (key: string) => `STAGING_${key}`;

/**
 * Clés de STAGING_ENV complétées par celles des secrets à part (SEPARATE_KEYS, lus dans `secrets`, en pratique
 * process.env). Une clé donnée à part remplace la ligne de STAGING_ENV, plus ancienne ; un secret vide ou absent ne change
 * rien. La valeur seule est attendue ; « CLÉ=valeur » collé en entier est accepté, comme les guillemets et les espaces
 * autour. `used` : clés prises dans un secret à part. Les problèmes ne citent jamais la valeur.
 */
export function withSeparateSecrets(env: StagingEnv, secrets: Record<string, string | undefined>): { env: StagingEnv; problems: string[]; used: string[] } {
  const out: StagingEnv = { ...env };
  const problems: string[] = [];
  const used: string[] = [];
  for (const key of SEPARATE_KEYS) {
    const name = separateSecretName(key);
    let value = (secrets[name] ?? "").trim();
    for (const prefix of [`${key}=`, `${name}=`]) if (value.startsWith(prefix)) value = value.slice(prefix.length).trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) value = value.slice(1, -1).trim();
    if (!value) continue;
    if (/\s/.test(value)) {
      problems.push(`${name} : la valeur contient un espace ou un retour à la ligne. Dans GitHub, mettez à jour ce secret avec la clé seule, sans autre texte.`);
      continue;
    }
    out[key] = value;
    used.push(key);
  }
  return { env: out, problems, used };
}

/**
 * Adresse publique du staging : STAGING_DOMAIN, donnée dans STAGING_ENV ou choisie par lire-env (resolveStagingDomain)
 * avant les autres étapes. Jamais une adresse supposée : elle pourrait appartenir à un autre compte.
 */
export function stagingDomain(env: StagingEnv): string {
  if (!env.STAGING_DOMAIN) throw new Error("Adresse du staging inconnue : lire-env la choisit avant les autres étapes (resolveStagingDomain).");
  return env.STAGING_DOMAIN.toLowerCase();
}

/**
 * Secret de la tâche planifiée du staging : CRON_SECRET si elle est donnée, sinon dérivé du jeton Vercel. Le même à
 * chaque exécution du workflow, sans être stocké ailleurs que dans STAGING_ENV et sur Vercel.
 */
export function stagingCronSecret(env: StagingEnv): string {
  if (env.CRON_SECRET) return env.CRON_SECRET;
  if (!env.VERCEL_TOKEN) return "";
  return createHmac("sha256", env.VERCEL_TOKEN).update(`${STAGING_PROJECT}:cron`).digest("hex");
}

/** Mot de passe contenu dans DATABASE_URL (vide s'il n'y en a pas, null si l'adresse est illisible). */
function databasePassword(url: string): string | null {
  try {
    return decodeURIComponent(new URL(url).password);
  } catch {
    return null;
  }
}

/** Expéditeur de test de Resend (onboarding@resend.dev) : sans domaine vérifié, il n'envoie qu'à l'adresse du compte Resend. */
export const usesResendTestSender = (env: StagingEnv) => /@resend\.dev>?\s*$/i.test(env.EMAIL_FROM ?? "");

/**
 * Boîte qui reçoit tous les emails du staging (EMAIL_REDIRECT_TO du site, lib/server/config.ts) : celle donnée dans
 * STAGING_ENV, sinon ADMIN_EMAIL avec l'expéditeur de test de Resend (qui refuserait tout autre destinataire) ; sinon
 * aucune, chaque email part à son destinataire.
 */
export const stagingEmailBox = (env: StagingEnv): string | null => env.EMAIL_REDIRECT_TO ?? (usesResendTestSender(env) && env.ADMIN_EMAIL ? env.ADMIN_EMAIL : null);

/**
 * Double authentification de l'équipe sur le staging : facultative par défaut (choix du propriétaire, décembre 2026),
 * obligatoire avec ADMIN_2FA_OPTIONAL=0 dans STAGING_ENV. Toute autre valeur est refusée par les règles de démarrage du
 * site (stagingProblems).
 */
export const stagingAdmin2faOptional = (env: StagingEnv) => (env.ADMIN_2FA_OPTIONAL ?? "1").trim() === "1";

/**
 * Variables du site sur Vercel : clés du site présentes, boîte unique des emails, double authentification de l'équipe
 * (facultative par défaut, stagingAdmin2faOptional), adresse publique et secret de la tâche planifiée.
 */
export function appEnvFor(env: StagingEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of APP_KEYS) if (env[key]) out[key] = env[key];
  const box = stagingEmailBox(env);
  if (box) out.EMAIL_REDIRECT_TO = box;
  out.ADMIN_2FA_OPTIONAL = env.ADMIN_2FA_OPTIONAL ?? "1";
  // Adresse encore inconnue (contrôle des clés, avant resolveStagingDomain) : pas d'APP_URL, facultative pour le site.
  if (env.STAGING_DOMAIN) out.APP_URL = `https://${stagingDomain(env)}`;
  const cron = stagingCronSecret(env);
  if (cron) out.CRON_SECRET = cron;
  return out;
}

const HOSTNAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const EMAIL = /^[^\s<>@,]+@[^\s<>@,]+\.[^\s<>@,]+$/;

/**
 * Problèmes qui empêchent l'action demandée (liste vide : on peut continuer). « deployer » exige toutes les clés du
 * déploiement et applique au site les règles de démarrage de la production (lib/server/config.ts), avec VERCEL_ENV à
 * « preview » comme sur Vercel ; « verifier » n'a besoin que de l'adresse ; « tester » (scripts/staging-tests.ts), de la
 * base du staging et du secret dont dérivent la clé des codes et celui du relevé des vues.
 */
export function stagingProblems(env: StagingEnv, mode: "deployer" | "verifier" | "tester"): string[] {
  const problems: string[] = [];
  // Jamais de clé Chargily réelle sur le staging, quelle que soit l'action : rien n'est envoyé nulle part.
  if (env.CHARGILY_SECRET_KEY && !env.CHARGILY_SECRET_KEY.startsWith("test_")) {
    problems.push("CHARGILY_SECRET_KEY n'est pas une clé de test (« test_sk_… ») : le staging refuse toute clé réelle, aucun argent réel n'y circule.");
  }
  if (env.STAGING_DOMAIN && !HOSTNAME.test(env.STAGING_DOMAIN.toLowerCase())) {
    problems.push("STAGING_DOMAIN invalide : un nom de domaine seul, sans https:// ni /, par exemple loop-staging.vercel.app.");
  }
  if (mode === "verifier") {
    if (!env.STAGING_DOMAIN && !env.VERCEL_TOKEN) problems.push("Clé manquante dans STAGING_ENV : VERCEL_TOKEN (ou STAGING_DOMAIN), pour trouver l'adresse du staging.");
    return problems;
  }
  if (mode === "tester") {
    if (!env.DATABASE_URL) problems.push("Clé manquante dans STAGING_ENV : DATABASE_URL (base du staging, où les tests lisent les codes envoyés par email).");
    if (!env.VERCEL_TOKEN && (!env.CRON_SECRET || !env.STAGING_DOMAIN)) {
      problems.push("Clé manquante dans STAGING_ENV : VERCEL_TOKEN (ou CRON_SECRET et STAGING_DOMAIN), dont dérivent le secret et l'adresse du staging.");
    }
    return problems;
  }

  const missing = REQUIRED_KEYS.filter((key) => !env[key]);
  if (missing.length) problems.push(`Clés manquantes dans STAGING_ENV : ${missing.join(", ")}.`);
  if (env.DATABASE_URL && !/^postgres(?:ql)?:\/\//.test(env.DATABASE_URL)) {
    problems.push("DATABASE_URL invalide : l'adresse de la base commence par postgres:// ou postgresql:// (chaîne de connexion de Neon).");
  } else if (env.DATABASE_URL && (databasePassword(env.DATABASE_URL) ?? "").length < MIN_DB_PASSWORD) {
    problems.push(`DATABASE_URL : mot de passe de la base absent ou trop court (${MIN_DB_PASSWORD} caractères au moins). La base du staging est joignable depuis Internet : gardez le mot de passe généré par Neon.`);
  }
  // Règle de la ligne de commande de Vercel, qui refuse sinon le jeton après les migrations de la base.
  if (env.VERCEL_TOKEN && /\W/.test(env.VERCEL_TOKEN)) {
    problems.push("VERCEL_TOKEN invalide : lettres, chiffres et « _ » seulement. Recopiez le jeton créé sur Vercel, sans espace ni autre signe.");
  }
  if (env.ADMIN_EMAIL && !EMAIL.test(env.ADMIN_EMAIL)) problems.push("ADMIN_EMAIL invalide : une adresse email.");
  if (env.ADMIN_PASSWORD && env.ADMIN_PASSWORD.length < 10) problems.push("ADMIN_PASSWORD trop court : 10 caractères au moins.");
  if (Boolean(env.INSTAGRAM_ACCESS_TOKEN) !== Boolean(env.INSTAGRAM_BUSINESS_ID)) {
    problems.push("Instagram : INSTAGRAM_ACCESS_TOKEN et INSTAGRAM_BUSINESS_ID vont ensemble ; donnez les deux ou aucun.");
  }
  // Connexion avec Google ou Discord : sans l'une des deux valeurs, le bouton resterait caché sans rien dire.
  for (const [provider, id, secret] of [["Google", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"], ["Discord", "DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET"]]) {
    if (Boolean(env[id]) !== Boolean(env[secret])) problems.push(`${provider} : ${id} et ${secret} vont ensemble ; donnez les deux ou aucun.`);
  }
  // Règles de démarrage du site (base, Resend, expéditeur, secret de la tâche planifiée…) : un staging qui ne les
  // respecte pas refuserait de démarrer après sa mise en ligne.
  if (!missing.length) {
    for (const error of productionConfigErrors({ ...appEnvFor(env), VERCEL_ENV: "preview" })) problems.push(`Site : ${error}`);
  }
  return problems;
}

/** Ce que le staging fera ou ne fera pas avec ces clés (noms seulement, aucune valeur). */
export function stagingSummary(env: StagingEnv): string[] {
  const has = (...keys: string[]) => keys.every((key) => env[key]);
  return [
    `Adresse : https://${env.STAGING_DOMAIN ? stagingDomain(env) : defaultStagingDomain("<compte Vercel>")}`,
    `YouTube : ${has("YOUTUBE_API_KEY") ? "vraie clé, vérifications et relevés réels" : "pas de clé, vérifications refusées"}`,
    `Instagram : ${has("INSTAGRAM_ACCESS_TOKEN", "INSTAGRAM_BUSINESS_ID") ? "vraies clés" : "pas de clé, vérifications refusées"}`,
    `Facebook : ${has("FACEBOOK_ACCESS_TOKEN") ? "vraie clé (vues relevées à la main)" : "pas de clé, vérifications refusées"}`,
    "TikTok : aucune API branchée",
    `Connexion avec Google : ${has("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET") ? "clés présentes, bouton proposé" : "pas de clé, bouton caché"}`,
    `Connexion avec Discord : ${has("DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET") ? "clés présentes, bouton proposé" : "pas de clé, bouton caché"}`,
    `Paiement en ligne : ${has("CHARGILY_SECRET_KEY") ? "Chargily en mode test, aucune carte débitée" : "pas de clé, paiement en ligne refusé"}`,
    `Double authentification de l'équipe : ${stagingAdmin2faOptional(env) ? "facultative (mot de passe seul pour un compte qui ne l'a pas activée)" : "obligatoire, comme en production"}`,
    `Emails : ${stagingEmailBox(env) ? `tous vers une seule boîte (${env.EMAIL_REDIRECT_TO ? "EMAIL_REDIRECT_TO" : "ADMIN_EMAIL, expéditeur de test de Resend"}), destinataire rappelé dans l'objet` : "envoyés à leurs destinataires"}`,
    `Alertes par email : ${has("ALERT_EMAIL") ? "oui" : "non (ALERT_EMAIL absente)"}`,
    `Sauvegarde R2 : ${has("R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "BACKUP_PASSPHRASE") ? "clés présentes" : "clés absentes"}`,
  ];
}

/** Échappement des données d'une commande de workflow GitHub (::add-mask::…). */
const escapeCommand = (value: string) => value.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");

/** Commandes qui masquent chaque valeur dans les journaux de GitHub Actions ; une valeur sur plusieurs lignes l'est ligne par ligne. */
export function maskCommands(values: string[]): string {
  const parts = new Set<string>();
  for (const value of values) {
    if (!value) continue;
    parts.add(value);
    for (const line of value.split(/\r?\n/)) if (line.trim()) parts.add(line);
  }
  return [...parts].map((part) => `::add-mask::${escapeCommand(part)}\n`).join("");
}

/** Lignes à ajouter au fichier $GITHUB_ENV (syntaxe « CLÉ<<délimiteur », sûre pour les valeurs sur plusieurs lignes). */
export function githubEnvLines(vars: Record<string, string>, delimiter: string): string {
  return Object.entries(vars)
    .map(([key, value]) => {
      if (value.includes(delimiter)) throw new Error(`La valeur de ${key} contient le délimiteur : relancez.`);
      return `${key}<<${delimiter}\n${value}\n${delimiter}\n`;
    })
    .join("");
}

/** Une valeur à rechercher : la clé à nommer et le texte à trouver (jamais affiché). */
export type Needle = { key: string; text: string };

/** Longueur minimale d'une valeur recherchée : en dessous, un mot courant de la page la donnerait par hasard. */
export const MIN_NEEDLE = 8;

/**
 * Valeurs secrètes à chercher dans ce que reçoit le navigateur : chaque secret présent, plus le mot de passe seul de
 * DATABASE_URL (MIN_DB_PASSWORD caractères au moins) et chaque ligne de la clé privée d'Apple.
 */
export function secretNeedles(env: StagingEnv): Needle[] {
  const needles: Needle[] = [];
  const add = (key: string, text: string) => {
    if (text.length >= MIN_NEEDLE && !needles.some((n) => n.text === text)) needles.push({ key, text });
  };
  for (const key of SECRET_KEYS) {
    const value = key === "CRON_SECRET" ? stagingCronSecret(env) : env[key];
    if (!value) continue;
    add(key, value);
    // Le mot de passe seul aussi, s'il est assez long : un mot de passe court (refusé au déploiement) serait un mot
    // courant, comme « postgres », présent par hasard dans les fichiers construits.
    if (key === "DATABASE_URL") {
      const password = databasePassword(value);
      if (password && password.length >= MIN_DB_PASSWORD) add(key, password);
    }
    if (key === "APPLE_PRIVATE_KEY") for (const line of value.split(/\\n|\r?\n/)) if (!line.startsWith("-----")) add(key, line.trim());
  }
  return needles;
}

/** Clés dont une valeur apparaît dans ce contenu. */
export function secretsIn(content: Buffer | string, needles: Needle[]): string[] {
  const buffer = typeof content === "string" ? Buffer.from(content) : content;
  return [...new Set(needles.filter((needle) => buffer.includes(needle.text)).map((needle) => needle.key))];
}

/**
 * Fichiers d'un dossier (récursif) : nombre lu, et ceux qui contiennent une valeur secrète (chemin relatif et clés).
 * Les liens vers un dossier ne sont pas suivis : dans .vercel/output, chaque route est un lien vers l'un des dossiers de
 * fonction déjà lus.
 */
export async function secretsInDirectory(dir: string, needles: Needle[]): Promise<{ files: number; found: { file: string; keys: string[] }[] }> {
  const found: { file: string; keys: string[] }[] = [];
  let files = 0;
  const walk = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() || (entry.isSymbolicLink() && (await stat(path)).isFile())) {
        files++;
        const keys = secretsIn(await readFile(path), needles);
        if (keys.length) found.push({ file: relative(dir, path), keys });
      }
    }
  };
  await walk(dir);
  return { files, found };
}

/** Adresse du déploiement dans la sortie de « vercel deploy » (JSON avec --json, sinon texte). */
export function deploymentUrlFrom(output: string): string | null {
  const text = output.trim();
  try {
    const data = JSON.parse(text) as Record<string, unknown>;
    const candidates = [data.url, data.deploymentUrl, (data.deployment as Record<string, unknown> | undefined)?.url];
    for (const candidate of candidates) {
      if (typeof candidate === "string" && candidate) return candidate.startsWith("https://") ? candidate : `https://${candidate}`;
    }
  } catch {
    // Pas du JSON : adresse cherchée dans le texte.
  }
  const match = text.match(/https:\/\/[a-z0-9.-]+\.vercel\.app\b/i);
  return match ? match[0] : null;
}

/** Résultat d'un contrôle de l'adresse du staging. */
export type Check = { ok: boolean; warning?: boolean; label: string };

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** En-têtes de sécurité attendus sur les pages (lib/security-headers.ts). */
const PAGE_HEADERS = ["content-security-policy", "strict-transport-security", "x-content-type-options", "x-frame-options", "referrer-policy"];

/** Ressources de la page servies par le site (scripts, styles, dictionnaires) : chemins relatifs à l'origine. */
export function assetPaths(html: string): string[] {
  const paths = new Set<string>();
  for (const match of html.matchAll(/\b(?:src|href)=["']([^"'#?]+)(?:\?[^"']*)?["']/g)) {
    const path = match[1];
    if (path.startsWith("/") && !path.startsWith("//") && /\.(?:js|mjs|css|json)$/.test(path)) paths.add(path);
  }
  return [...paths];
}

/**
 * Contrôles de l'adresse publique du staging, sans compte : pages en trois langues et application en 200, en-têtes de
 * sécurité, état du service, API fermée sans session, et aucune valeur secrète dans les pages ni dans leurs scripts,
 * styles et dictionnaires. La première page est redemandée quelques fois : un alias tout juste déplacé peut tarder.
 */
export async function verifyStaging(base: string, needles: Needle[], fetchImpl: FetchLike = fetch, retry = { tries: 10, delayMs: 6000 }): Promise<Check[]> {
  const checks: Check[] = [];
  const origin = new URL(base).origin;
  const get = (path: string) => fetchImpl(`${origin}${path}`, { redirect: "manual", headers: { "user-agent": "loop-staging-check" } });

  let home: Response | null = null;
  for (let attempt = 1; attempt <= retry.tries; attempt++) {
    try {
      home = await get("/");
      if (home.status === 200) break;
    } catch {
      home = null;
    }
    if (attempt < retry.tries) await new Promise((resolve) => setTimeout(resolve, retry.delayMs));
  }
  if (!home || home.status !== 200) {
    checks.push({ ok: false, label: `Accueil : ${home ? `réponse ${home.status}` : "aucune réponse"} au lieu de 200` });
    return checks;
  }
  const homeHeaders = home.headers;
  const homeHtml = await home.text();
  checks.push({ ok: true, label: "Accueil : 200" });
  const missingHeaders = PAGE_HEADERS.filter((name) => !homeHeaders.get(name));
  checks.push(missingHeaders.length ? { ok: false, label: `En-têtes de sécurité absents : ${missingHeaders.join(", ")}` } : { ok: true, label: "En-têtes de sécurité présents" });
  const robots = homeHeaders.get("x-robots-tag");
  checks.push({ ok: true, warning: !robots?.includes("noindex"), label: robots?.includes("noindex") ? "Moteurs de recherche : page non indexée (noindex)" : "Moteurs de recherche : aucun en-tête noindex, la page peut être indexée" });

  const pages: Record<string, string> = { "/": homeHtml };
  for (const path of ["/en", "/ar", "/espace"]) {
    const res = await get(path);
    checks.push({ ok: res.status === 200, label: `${path} : ${res.status}` });
    if (res.status === 200) pages[path] = await res.text();
  }

  const healthRes = await get("/api/health");
  let health: Record<string, unknown> = {};
  try {
    health = (await healthRes.json()) as Record<string, unknown>;
  } catch {
    // Réponse illisible : contrôlée ci-dessous.
  }
  checks.push({ ok: health.database === "ok", label: `Base de données : ${String(health.database ?? `réponse ${healthRes.status}`)}` });
  checks.push({ ok: health.email === "ok", label: `Envoi des emails : ${String(health.email ?? "inconnu")}` });
  // Les tâches planifiées de Vercel ne tournent que sur les déploiements de production : sur le staging, le relevé des
  // vues est appelé toutes les heures par GitHub Actions (staging-releve.yml, une fois sur main) ou lancé par l'équipe
  // (« Relever les vues maintenant »). « late » reste possible entre deux, sans panne.
  checks.push({ ok: true, warning: health.views === "late", label: `Relevé des vues : ${String(health.views ?? "inconnu")}` });

  // API réservée à l'équipe : sans session, refusée (/api/state, elle, répond à tous avec les données publiques).
  const admin = await get("/api/admin/users");
  checks.push({ ok: admin.status === 401, label: `API de l'équipe sans session : ${admin.status} (401 attendu)` });

  const leaks: string[] = [];
  for (const [path, html] of Object.entries(pages)) for (const key of secretsIn(html, needles)) leaks.push(`${key} dans ${path}`);
  const assets = [...new Set(Object.values(pages).flatMap(assetPaths))];
  let scanned = 0;
  for (const path of assets.slice(0, 300)) {
    const res = await get(path);
    if (res.status !== 200) continue;
    scanned++;
    for (const key of secretsIn(Buffer.from(await res.arrayBuffer()), needles)) leaks.push(`${key} dans ${path}`);
  }
  checks.push(
    leaks.length
      ? { ok: false, label: `Secret visible par le navigateur : ${leaks.join(", ")}` }
      : { ok: true, label: `Aucun secret dans les ${Object.keys(pages).length} pages et leurs ${scanned} fichiers (${needles.length} valeurs cherchées)` },
  );
  return checks;
}

/** Erreur de l'API de Vercel : ce qui était demandé, le statut et le message de Vercel (jamais une valeur envoyée). */
export class VercelApiError extends Error {}

const VERCEL_API = "https://api.vercel.com";

/** Variables gérées par le workflow sur Vercel : celles du site, l'adresse publique et le secret de la tâche planifiée. */
const MANAGED_KEYS: readonly string[] = [...APP_KEYS, "APP_URL", "CRON_SECRET"];

type VercelReply = { status: number; data: unknown };
type VercelApi = {
  call: (method: string, path: string, query: Record<string, string>, body?: unknown) => Promise<VercelReply>;
  /** Refus de Vercel : ce qui était demandé, le statut et le message de Vercel (jamais une valeur envoyée). */
  failure: (what: string, res: VercelReply) => VercelApiError;
};

/** Appels à l'API de Vercel avec le jeton du staging (jamais affiché). */
export function vercelApi(env: StagingEnv, fetchImpl: FetchLike = fetch): VercelApi {
  return {
    async call(method, path, query, body) {
      const url = new URL(path, VERCEL_API);
      for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
      const headers: Record<string, string> = { authorization: `Bearer ${env.VERCEL_TOKEN}` };
      if (body !== undefined) headers["content-type"] = "application/json";
      const res = await fetchImpl(url.toString(), { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await res.text();
      let data: unknown = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      return { status: res.status, data };
    },
    failure(what, res) {
      const error = (res.data as { error?: { code?: string; message?: string } } | null)?.error;
      return new VercelApiError(`${what} : réponse ${res.status} de Vercel${error?.code ? ` (${error.code})` : ""}${error?.message ? ` : ${error.message}` : ""}`);
    },
  };
}

/**
 * Compte Vercel du staging : `query` le désigne dans chaque appel ; `slug`, son nom court quand il est connu sans autre
 * appel (sinon null, voir accountSlug).
 */
export type VercelScope = { query: Record<string, string>; slug: string | null };

/**
 * Compte Vercel du staging : l'équipe VERCEL_TEAM, sinon la seule équipe que le jeton ouvre (un compte Hobby a son
 * équipe personnelle), sinon le compte personnel du jeton. Plusieurs équipes : VERCEL_TEAM est demandée.
 */
export async function vercelScope(env: StagingEnv, api: VercelApi): Promise<VercelScope> {
  if (env.VERCEL_TEAM) {
    return env.VERCEL_TEAM.startsWith("team_") ? { query: { teamId: env.VERCEL_TEAM }, slug: null } : { query: { slug: env.VERCEL_TEAM }, slug: env.VERCEL_TEAM };
  }
  const res = await api.call("GET", "/v2/teams", { limit: "20" });
  if (res.status !== 200) throw api.failure("Lecture des équipes Vercel du jeton", res);
  const teams = (res.data as { teams?: { id: string; slug: string }[] } | null)?.teams ?? [];
  if (teams.length > 1) {
    throw new VercelApiError(`Le jeton Vercel ouvre ${teams.length} équipes (${teams.map((t) => t.slug).join(", ")}) : ajoutez à STAGING_ENV la ligne VERCEL_TEAM=<nom de l'équipe du staging>.`);
  }
  return teams.length === 1 ? { query: { teamId: teams[0].id }, slug: teams[0].slug } : { query: {}, slug: null };
}

/** Nom court du compte Vercel du staging : celui de l'équipe, ou le nom d'utilisateur du compte personnel. */
async function accountSlug(scope: VercelScope, api: VercelApi): Promise<string> {
  if (scope.slug) return scope.slug;
  if (scope.query.teamId) {
    const res = await api.call("GET", `/v2/teams/${scope.query.teamId}`, {});
    if (res.status !== 200) throw api.failure("Lecture de l'équipe Vercel VERCEL_TEAM", res);
    return String((res.data as { slug?: string } | null)?.slug ?? "");
  }
  const res = await api.call("GET", "/v2/user", {});
  if (res.status !== 200) throw api.failure("Lecture du compte Vercel du jeton", res);
  return String((res.data as { user?: { username?: string } } | null)?.user?.username ?? "");
}

/**
 * Adresse publique du staging : STAGING_DOMAIN si elle est donnée, sinon loop-staging-<nom court du compte>.vercel.app,
 * la même à chaque passage pour un même compte Vercel. Choisie par lire-env et par le relevé des vues, avant tout appel
 * au site.
 */
export async function resolveStagingDomain(env: StagingEnv, fetchImpl: FetchLike = fetch): Promise<string> {
  if (env.STAGING_DOMAIN) return stagingDomain(env);
  if (!env.VERCEL_TOKEN) throw new VercelApiError("Adresse du staging inconnue : STAGING_ENV n'a ni STAGING_DOMAIN ni VERCEL_TOKEN.");
  const api = vercelApi(env, fetchImpl);
  const slug = await accountSlug(await vercelScope(env, api), api);
  const domain = defaultStagingDomain(slug);
  if (!slug || !HOSTNAME.test(domain)) {
    throw new VercelApiError("Aucune adresse par défaut possible pour ce compte Vercel : ajoutez à STAGING_ENV la ligne STAGING_DOMAIN=<nom>.vercel.app.");
  }
  return domain;
}

/** Contrôle de l'adresse avant l'envoi d'un secret. `missing` : rien de ce compte Vercel à cette adresse (pas encore déployé). */
export type AddressCheck = { ok: boolean; missing?: boolean; label: string };

/**
 * L'adresse mène-t-elle au projet loop-staging de ce compte Vercel ? Vérifié avant d'envoyer un secret au site (relevé
 * des vues, tests automatiques) : une adresse en .vercel.app prise par un autre compte ne reçoit jamais rien.
 */
export async function stagingAddressOwned(env: StagingEnv, domain: string, fetchImpl: FetchLike = fetch): Promise<AddressCheck> {
  const api = vercelApi(env, fetchImpl);
  const { query } = await vercelScope(env, api);
  const project = await api.call("GET", `/v9/projects/${STAGING_PROJECT}`, query);
  if (project.status === 404) return { ok: false, missing: true, label: `Aucun projet ${STAGING_PROJECT} sur ce compte Vercel : lancez d'abord l'action deployer.` };
  if (project.status !== 200) throw api.failure(`Lecture du projet ${STAGING_PROJECT}`, project);
  const projectId = (project.data as { id?: string } | null)?.id;
  // Lue avec l'équipe du staging : une adresse d'un autre compte n'y est pas (404).
  const alias = await api.call("GET", `/v4/aliases/${encodeURIComponent(domain)}`, query);
  if (alias.status === 404) return { ok: false, missing: true, label: `${domain} n'est pas une adresse de ce compte Vercel : lancez d'abord l'action deployer.` };
  if (alias.status !== 200) throw api.failure(`Lecture de l'adresse ${domain}`, alias);
  const target = alias.data as { projectId?: string | null; deploymentId?: string | null; deployment?: { id?: string } | null } | null;
  let targetProject = target?.projectId ?? null;
  const deploymentId = target?.deploymentId ?? target?.deployment?.id ?? null;
  // Projet non indiqué sur l'adresse : celui du déploiement vers lequel elle mène.
  if (!targetProject && deploymentId) {
    const deployment = await api.call("GET", `/v13/deployments/${encodeURIComponent(deploymentId)}`, query);
    if (deployment.status !== 200) throw api.failure(`Lecture du déploiement de l'adresse ${domain}`, deployment);
    targetProject = (deployment.data as { projectId?: string } | null)?.projectId ?? null;
  }
  if (!projectId || targetProject !== projectId) {
    return { ok: false, label: `${domain} mène à un autre projet Vercel que ${STAGING_PROJECT} : rien n'est envoyé.` };
  }
  return { ok: true, label: `${domain} mène au projet ${STAGING_PROJECT} de ce compte Vercel` };
}

export type VercelProject = {
  /** Équipe propriétaire du projet (VERCEL_ORG_ID de la ligne de commande). */
  orgId: string;
  projectId: string;
  /** Projet créé par cet appel. */
  created: boolean;
  /**
   * Page de garde à mettre en ligne (déploiement de production, voir le workflow) : aucun déploiement de production
   * encore (le tout premier d'un projet en est toujours un chez Vercel), ou une page de garde qui renvoie vers une autre
   * adresse que celle du staging (meta loopStagingDomain posée à sa mise en ligne).
   */
  placeholderNeeded: boolean;
  /** Noms des variables envoyées, et de celles retirées parce qu'elles ne sont plus dans STAGING_ENV. */
  envSet: string[];
  envRemoved: string[];
  /**
   * Région des fonctions : STAGING_REGION, ou null si Vercel a refusé de la choisir (offre gratuite) : les fonctions
   * restent alors dans la région par défaut du compte, plus loin de la base (réponses plus lentes, sans autre effet).
   */
  region: string | null;
};

/**
 * Projet Vercel du staging : créé s'il n'existe pas, ouvert au public (sans connexion Vercel, comme le serait la
 * production), fonctions à Francfort, variables du site à jour pour les déploiements de test. Une clé retirée de
 * STAGING_ENV est retirée de Vercel : STAGING_ENV reste la seule source des clés.
 */
export async function prepareVercelProject(env: StagingEnv, fetchImpl: FetchLike = fetch): Promise<VercelProject> {
  const domain = stagingDomain(env);
  const api = vercelApi(env, fetchImpl);
  const { call, failure } = api;
  const team = (await vercelScope(env, api)).query;

  let created = false;
  let res = await call("GET", `/v9/projects/${STAGING_PROJECT}`, team);
  if (res.status === 404) {
    res = await call("POST", "/v11/projects", team, { name: STAGING_PROJECT, framework: "nextjs" });
    if (res.status !== 200 && res.status !== 201) throw failure(`Création du projet ${STAGING_PROJECT}`, res);
    created = true;
  } else if (res.status !== 200) throw failure(`Lecture du projet ${STAGING_PROJECT}`, res);
  const project = res.data as { id: string; accountId: string };

  // Construction comme dans la CI : Node.js 22, installation exacte du package-lock, puis « npm run build » (qui écrit
  // l'application /espace avec web/build.mjs avant « next build »).
  const build = { framework: "nextjs", nodeVersion: "22.x", installCommand: "npm ci", buildCommand: "npm run build" };
  let region: string | null = STAGING_REGION;
  const settings = await call("PATCH", `/v9/projects/${project.id}`, team, { ssoProtection: null, serverlessFunctionRegion: STAGING_REGION, ...build });
  if (settings.status !== 200) {
    // L'offre gratuite de Vercel (Hobby) n'a qu'une région de fonctions, dont le choix n'est pas garanti : second essai
    // sans la région. Si celui-ci échoue aussi, le refus vient d'ailleurs : la première réponse est rapportée.
    const retry = await call("PATCH", `/v9/projects/${project.id}`, team, { ssoProtection: null, ...build });
    if (retry.status !== 200) throw failure("Réglages du projet (accès public, région, construction)", settings);
    region = null;
  }

  const desired = appEnvFor(env);
  const list = await call("GET", `/v10/projects/${project.id}/env`, team);
  if (list.status !== 200) throw failure("Lecture des variables du projet", list);
  const items = (Array.isArray(list.data) ? list.data : ((list.data as { envs?: unknown[] } | null)?.envs ?? [])) as { id: string; key: string; target?: string | string[] }[];
  const envRemoved: string[] = [];
  for (const item of items) {
    const targets = Array.isArray(item.target) ? item.target : item.target ? [item.target] : [];
    if (!MANAGED_KEYS.includes(item.key) || item.key in desired || !targets.includes("preview")) continue;
    const removed = await call("DELETE", `/v9/projects/${project.id}/env/${item.id}`, team);
    if (removed.status !== 200) throw failure(`Retrait de ${item.key}`, removed);
    envRemoved.push(item.key);
  }
  const body = Object.entries(desired).map(([key, value]) => ({ key, value, type: "encrypted", target: ["preview"] }));
  const upsert = await call("POST", `/v10/projects/${project.id}/env`, { ...team, upsert: "true" }, body);
  if (upsert.status !== 200 && upsert.status !== 201) throw failure("Envoi des variables du site", upsert);

  const productions = await call("GET", "/v7/deployments", { ...team, projectId: project.id, target: "production", limit: "1" });
  if (productions.status !== 200) throw failure("Lecture des déploiements du projet", productions);
  type Listed = { meta?: Record<string, string>; state?: string; readyState?: string };
  const latest = ((productions.data as { deployments?: Listed[] } | null)?.deployments ?? [])[0];
  // Une page de garde en ligne (pas en échec) qui renvoie déjà vers cette adresse n'est pas remise en ligne.
  const online = (latest?.state ?? latest?.readyState ?? "READY") === "READY";
  const placeholderNeeded = !latest || !online || latest.meta?.loopStagingDomain !== domain;

  return { orgId: project.accountId, projectId: project.id, created, placeholderNeeded, envSet: Object.keys(desired), envRemoved, region };
}

/** En-tête du staging sur toutes ses réponses : copie de test, jamais indexée par les moteurs de recherche. */
export const STAGING_NOINDEX = { source: "/(.*)", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] } as const;

/**
 * vercel.json du staging : celui du dépôt sans tâche planifiée (« crons »), avec l'en-tête STAGING_NOINDEX ajouté à ses
 * en-têtes. L'offre gratuite de Vercel (Hobby) refuse un déploiement dont une tâche tourne plus d'une fois par jour, et
 * Vercel ne lance ces tâches que sur les déploiements de production : sur le staging, le relevé des vues est appelé par
 * GitHub Actions (runStagingViews). Seule la copie du dépôt dans GitHub Actions est réécrite, juste avant
 * « vercel build » : le vercel.json de la production ne change pas.
 */
export function stagingVercelConfig(text: string): { config: string; removed: number } {
  const data = JSON.parse(text) as Record<string, unknown>;
  const removed = Array.isArray(data.crons) ? data.crons.length : 0;
  delete data.crons;
  data.headers = [...(Array.isArray(data.headers) ? data.headers : []), STAGING_NOINDEX];
  return { config: `${JSON.stringify(data, null, 2)}\n`, removed };
}

/** Délai d'un appel du relevé des vues : la route peut travailler 5 minutes (maxDuration de app/api/cron/views). */
export const VIEWS_CALL_TIMEOUT_MS = 330_000;

/**
 * Réponse d'un appel du relevé des vues du staging (jamais le secret envoyé). `warning` : staging introuvable à son
 * adresse (pas encore déployé) ; signalé sans échec, pour ne pas faire échouer le workflow toutes les heures.
 */
export type ViewsCall = { ok: boolean; warning?: boolean; status: number | null; label: string };

/**
 * Relevé des vues du staging, appelé par GitHub Actions au lieu de Vercel Cron : même adresse, même secret
 * (Authorization: Bearer CRON_SECRET) que la tâche planifiée de la production. La route ne relève que si c'est dû
 * (toutes les 6 heures) ; un appel plus fréquent répond « skipped », sans rien faire. Elle clôture aussi les semaines
 * terminées du classement.
 */
export async function runStagingViews(env: StagingEnv, fetchImpl: FetchLike = fetch, timeoutMs = VIEWS_CALL_TIMEOUT_MS): Promise<ViewsCall> {
  const secret = stagingCronSecret(env);
  if (!secret) return { ok: false, status: null, label: "Secret de la tâche planifiée introuvable : VERCEL_TOKEN ou CRON_SECRET manquant dans STAGING_ENV." };
  if (!env.STAGING_DOMAIN) return { ok: false, status: null, label: "Adresse du staging inconnue : rien n'est appelé (resolveStagingDomain)." };
  const url = `https://${stagingDomain(env)}/api/cron/views`;
  let res: Response;
  try {
    res = await fetchImpl(url, { redirect: "manual", headers: { authorization: `Bearer ${secret}`, "user-agent": "loop-staging-releve" }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const cause = (err as Error & { cause?: { code?: string } }).cause?.code;
    return { ok: false, status: null, label: `Relevé des vues : aucune réponse de ${url} (${cause ?? (err as Error).name})` };
  }
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    // Réponse illisible : le statut suffit.
  }
  if (res.status === 404) {
    return { ok: true, warning: true, status: 404, label: `Relevé des vues : aucun staging à ${url} (pas encore déployé ?), rien n'est relevé` };
  }
  if (res.status !== 200) {
    // 401 de la route (« Accès refusé ») : le secret a changé dans STAGING_ENV depuis le dernier déploiement.
    const why = res.status === 401 && data.error === "Accès refusé"
      ? " : secret refusé, redéployez le staging (action deployer) pour remettre le secret à jour"
      : typeof data.error === "string" ? ` : ${data.error.slice(0, 200)}` : "";
    return { ok: false, status: res.status, label: `Relevé des vues : réponse ${res.status}${why}` };
  }
  // Champs de runViewsJob (lib/server/services/tracking.ts) ; seuls les nombres et les mots courts sont repris.
  const facts = Object.entries(data)
    .filter(([key, value]) => key !== "ok" && (typeof value === "number" || typeof value === "boolean" || (typeof value === "string" && value.length <= 40)))
    .map(([key, value]) => `${key} ${String(value)}`);
  return { ok: true, status: 200, label: `Relevé des vues : 200${facts.length ? ` (${facts.join(", ")})` : ""}` };
}

/**
 * Page de garde : contenu de la toute première mise en ligne du projet, que Vercel fait toujours en production. Une page
 * statique, sans fonction ni variable ni tâche planifiée, qui renvoie vers l'adresse du staging ; le site lui-même n'est
 * ensuite déployé qu'en test (« preview »).
 */
export function placeholderHtml(domain: string): string {
  return `<!doctype html>
<html lang="fr">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Staging</title></head>
<body style="font-family: system-ui, sans-serif; max-width: 36rem; margin: 4rem auto; padding: 0 1rem; line-height: 1.5">
<h1>Copie de test</h1>
<p>Cette adresse ne sert pas. La copie de test du site est à <a href="https://${domain}">https://${domain}</a>.</p>
</body>
</html>
`;
}
