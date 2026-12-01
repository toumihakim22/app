// Restauration d'une sauvegarde chiffrée (scripts/backup.ts) :
//   npm run db:restore -- --check <fichier>   vérifie le fichier (phrase secrète, intégrité) et affiche son contenu ;
//   npm run db:restore -- <fichier>           restaure dans RESTORE_DATABASE_URL, une base neuve et vide, puis compare
//                                             la base restaurée au manifeste de la sauvegarde, table par table.
// BACKUP_PASSPHRASE : phrase secrète de la sauvegarde. La base cible n'est jamais DATABASE_URL par défaut : une base qui
// contient déjà des tables est refusée, rien n'est écrasé.
import { checkBackup, restoreBackup } from "./backup";

const args = process.argv.slice(2), check = args.includes("--check"), file = args.find((a) => !a.startsWith("--"));
const passphrase = process.env.BACKUP_PASSPHRASE ?? "", target = process.env.RESTORE_DATABASE_URL;
const fail = (message: string) => {
  console.error(message);
  process.exit(1);
};
if (!file) fail("Indiquez le fichier de sauvegarde : npm run db:restore -- [--check] <fichier.backup>");
if (!passphrase) fail("BACKUP_PASSPHRASE manquante : phrase secrète de la sauvegarde.");
const summary = (m: { createdAt: string; serverVersion: string; tables: { rows: number }[]; sequences: unknown[] }) =>
  `sauvegarde du ${m.createdAt} (PostgreSQL ${m.serverVersion}) : ${m.tables.length} tables, ${m.tables.reduce((n, t) => n + t.rows, 0)} lignes, ${m.sequences.length} séquences`;
try {
  if (check) {
    const { manifest, dumpBytes } = await checkBackup(file!, passphrase);
    console.log(`Fichier valide, ${summary(manifest)} ; archive pg_dump de ${(dumpBytes / 1_048_576).toFixed(2)} Mo.`);
    for (const t of manifest.tables) console.log(`  ${t.table} : ${t.rows} lignes`);
  } else {
    if (!target) fail("RESTORE_DATABASE_URL manquante : adresse d'une base PostgreSQL neuve et vide où restaurer (jamais la base de production en service).");
    const started = Date.now();
    const { manifest, diffs } = await restoreBackup({ file: file!, passphrase, target: target! });
    if (diffs.length) {
      console.error(`Restauration terminée mais différente de la sauvegarde (${diffs.length} différence(s)) :\n- ${diffs.join("\n- ")}`);
      process.exit(2);
    }
    console.log(`Restauration vérifiée en ${((Date.now() - started) / 1000).toFixed(1)} s : ${summary(manifest)}, toutes identiques à la sauvegarde (lignes, contenu, séquences).`);
  }
} catch (err) {
  fail(`${check ? "Vérification" : "Restauration"} impossible : ${err instanceof Error ? err.message : String(err)}`);
}
