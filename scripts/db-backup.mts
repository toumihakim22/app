// Sauvegarde chiffrée de la base (scripts/backup.ts) : npm run db:backup
// DATABASE_URL : base à sauvegarder (adresse directe, sans pooler de connexions) ; BACKUP_PASSPHRASE : phrase secrète
// (16 caractères au moins, gardée hors du serveur : sans elle, la sauvegarde est illisible) ; BACKUP_DIR : dossier des
// sauvegardes (par défaut « backups ») ; BACKUP_KEEP : nombre de sauvegardes gardées dans ce dossier (par défaut 14).
import { createBackup, MIN_PASSPHRASE } from "./backup";

const url = process.env.DATABASE_URL, passphrase = process.env.BACKUP_PASSPHRASE ?? "";
const dir = process.env.BACKUP_DIR || "backups", keep = Number(process.env.BACKUP_KEEP || 14);
if (!url) {
  console.error("DATABASE_URL manquante : adresse de la base PostgreSQL à sauvegarder. (La base embarquée de développement se copie avec son dossier .data/pglite.)");
  process.exit(1);
}
if (passphrase.length < MIN_PASSPHRASE) {
  console.error(`BACKUP_PASSPHRASE manquante ou trop courte (${MIN_PASSPHRASE} caractères au moins) : phrase secrète qui chiffre la sauvegarde. Gardez-la hors du serveur (gestionnaire de mots de passe) : sans elle, la sauvegarde ne peut pas être restaurée.`);
  process.exit(1);
}
if (!Number.isInteger(keep) || keep < 1) {
  console.error("BACKUP_KEEP invalide : nombre entier de sauvegardes à garder, 1 au moins.");
  process.exit(1);
}
try {
  const started = Date.now();
  const { file, bytes, manifest, removed } = await createBackup({ url, dir, passphrase, keep });
  const rows = manifest.tables.reduce((n, t) => n + t.rows, 0);
  console.log(`Sauvegarde écrite : ${file} (${(bytes / 1_048_576).toFixed(2)} Mo, ${manifest.tables.length} tables, ${rows} lignes, PostgreSQL ${manifest.serverVersion}, ${((Date.now() - started) / 1000).toFixed(1)} s).`);
  if (removed.length) console.log(`Anciennes sauvegardes supprimées (${keep} gardées) : ${removed.join(", ")}.`);
} catch (err) {
  console.error(`Sauvegarde impossible : ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
