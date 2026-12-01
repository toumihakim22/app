// Seconde instance du serveur pour tests/routes/rate-limits.test.ts : un autre processus, avec sa propre connexion à la
// même base (DATABASE_URL), compte `n` requêtes de la limite et du sujet donnés, puis écrit { passed, refused } en JSON.
// Lancement : node --import tsx tests/routes/rate-limit-instance.ts <limite> <sujet> <n>
import { rateLimit, type LimitName } from "../../lib/server/rate-limit";

async function main() {
  const [name, subject, n] = process.argv.slice(2);
  let passed = 0, refused = 0;
  for (let i = 0; i < Number(n); i++) {
    try {
      await rateLimit(name as LimitName, subject);
      passed++;
    } catch (err) {
      if ((err as { status?: number }).status !== 429) throw err;
      refused++;
    }
  }
  process.stdout.write(JSON.stringify({ passed, refused }));
}

main().then(() => process.exit(0), (err) => {
  console.error(err);
  process.exit(1);
});
