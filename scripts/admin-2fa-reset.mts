// Double authentification d'un compte de l'équipe remise à zéro (téléphone perdu ou changé) : sa clé est retirée et ses
// sessions sont fermées ; à sa prochaine connexion, il active une nouvelle clé (lib/server/services/two-factor.ts). À
// lancer par une personne qui a accès à la base, juste avant que le titulaire se reconnecte :
//   DATABASE_URL=postgres://… npm run admin:2fa-reset -- equipe@exemple.dz
// Sans DATABASE_URL : base PGlite de développement (arrêtez d'abord `npm run dev`, PGlite n'accepte qu'un processus).
import { resetTwoFactor } from "../lib/server/services/two-factor";

const email = process.argv[2]?.trim();
if (!email) {
  console.error("Indiquez l'email du compte de l'équipe : npm run admin:2fa-reset -- equipe@exemple.dz");
  process.exit(1);
}
try {
  if (!(await resetTwoFactor(email))) {
    console.error(`Aucun compte de l'équipe n'a l'email ${email} : rien n'a été modifié.`);
    process.exit(1);
  }
  console.log(`Double authentification de ${email} remise à zéro et sessions fermées. À sa prochaine connexion, ce compte active une nouvelle clé : qu'il se connecte maintenant.`);
  process.exit(0);
} catch (err) {
  console.error("Remise à zéro impossible :", err);
  process.exit(1);
}
