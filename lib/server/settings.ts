import { getDb, schema, type Db } from "./db";
import { MIN_AGE_DEFAULT } from "./legal";

export const DEFAULT_SETTINGS = {
  maintenance: false,
  signupsOpen: true,
  announcement: "",
  /** Retrait minimum d'un clipper, en DA. */
  minWithdraw: 2000,
  /** Commission ClipBoost ajoutée au budget d'une campagne, en %. */
  commissionRate: 15,
  /** Budget minimum d'une campagne, en DA. */
  minBudget: 50000,
  /** Jours pendant lesquels un clip validé continue de rapporter. */
  earningDays: 7,
  /** Jours de rétention d'un gain avant qu'il soit retirable (contrôle anti-fraude). */
  holdDays: 3,
  /** Frais du retrait instantané : pourcentage et minimum en DA. */
  instantFeePercent: 2,
  instantMinFee: 100,
  /** Primes du classement hebdomadaire, en DA : du 1er au 10e (ClipBoost les paie, aucune campagne n'est débitée). */
  weeklyPrizes: [10000, 7000, 5000, 4000, 3000, 2500, 2000, 1500, 1000, 1000] as number[],
  /** Prime de parrainage, en DA : versée au parrain quand son filleul fait son premier retrait (payée par ClipBoost). */
  referralBonus: 1000,
  /**
   * Âge minimum pour s'inscrire : chaque clipper et chaque agence atteste l'avoir en acceptant les conditions (table
   * consents). Le relever redemande l'attestation à chacun à sa visite suivante (lib/server/legal.ts).
   */
  minAge: MIN_AGE_DEFAULT,
};

export type Settings = typeof DEFAULT_SETTINGS;

export async function getSettings(): Promise<Settings> {
  const db = await getDb();
  const rows = await db.select().from(schema.settings);
  const stored = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return { ...DEFAULT_SETTINGS, ...stored } as Settings;
}

/** Réglages dont la valeur change, avant et après. */
export type SettingChanges = Record<string, { before: unknown; after: unknown }>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Enregistre les réglages donnés, ensemble (une transaction). `changed` reçoit, dans la même transaction, les réglages
 * dont la valeur change, avant et après, s'il y en a : PATCH /api/admin/settings les inscrit au journal d'audit. Le
 * journal n'est pas importé ici, car la version autonome importe ce fichier pour DEFAULT_SETTINGS sans sa base
 * (web/offline/build.mjs).
 */
export async function saveSettings(patch: Partial<Settings>, changed?: (tx: Tx, changes: SettingChanges) => Promise<void>) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const stored = new Map((await tx.select().from(schema.settings)).map((r) => [r.key, r.value]));
    const changes: SettingChanges = {};
    for (const [key, value] of Object.entries(patch)) {
      const before = stored.has(key) ? stored.get(key) : DEFAULT_SETTINGS[key as keyof Settings];
      if (JSON.stringify(before) !== JSON.stringify(value)) changes[key] = { before, after: value };
      await tx.insert(schema.settings).values({ key, value }).onConflictDoUpdate({ target: schema.settings.key, set: { value } });
    }
    if (changed && Object.keys(changes).length) await changed(tx, changes);
  });
}
