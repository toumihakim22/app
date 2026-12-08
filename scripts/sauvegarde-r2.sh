#!/usr/bin/env bash
# Copie d'une sauvegarde chiffrée (npm run db:backup, scripts/backup.ts) dans un bucket compatible S3 (Cloudflare R2),
# puis preuve qu'elle est utilisable :
#   1. l'objet est dans le bucket, de la taille du fichier envoyé ;
#   2. relu depuis le bucket, il est identique, octet pour octet, au fichier envoyé ;
#   3. il est chiffré (ce n'est pas une archive pg_dump lisible) et la phrase secrète le déchiffre, intégrité vérifiée ;
#   4. restauré dans une base neuve, par un rôle sans droits de superutilisateur, il donne une base identique à la base
#      sauvegardée, table par table : lignes, contenu et séquences du manifeste de la sauvegarde (npm run db:restore).
# Usage : bash scripts/sauvegarde-r2.sh <fichier.backup>
# Variables : R2_BUCKET, S3_ENDPOINT (https://<ACCOUNT_ID>.r2.cloudflarestorage.com), AWS_ACCESS_KEY_ID,
# AWS_SECRET_ACCESS_KEY, AWS_DEFAULT_REGION (auto pour R2), BACKUP_PASSPHRASE ; PGHOST, PGPORT, PGUSER, PGPASSWORD : un
# serveur PostgreSQL de la version de la production, où une base neuve est créée pour la restauration ; PG_BIN facultatif
# (dossier de psql, pg_dump et pg_restore).
# La base et le rôle créés pour la restauration sont supprimés après une preuve réussie, gardés après un échec.
# Les journaux des outils restent dans un dossier temporaire, effacé à la fin : ni l'adresse de la base, ni le nom du
# bucket, ni les données ne sont affichés ; seulement le nom du fichier, sa taille et le nombre de tables et de lignes.
# Résumé dans GITHUB_STEP_SUMMARY quand il est défini (GitHub Actions).
set -euo pipefail

file=${1:?Indiquez le fichier de sauvegarde : bash scripts/sauvegarde-r2.sh <fichier.backup>}
: "${R2_BUCKET:?R2_BUCKET manquant}" "${S3_ENDPOINT:?S3_ENDPOINT manquant}" "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE manquante}"
[ -f "$file" ] || { echo "Fichier introuvable : $file" >&2; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
key=$(basename "$file")
bytes=$(stat -c %s "$file")
note() { if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then printf '%s\n' "$@" >> "$GITHUB_STEP_SUMMARY"; fi; }
fail() {
  echo "::error::$1"
  note "## Sauvegarde non prouvée" "" "$1"
  exit 1
}
s3() { aws --endpoint-url "$S3_ENDPOINT" "$@"; }

# Copie dans le bucket.
s3 s3 cp "$file" "s3://$R2_BUCKET/$key" --only-show-errors > "$work/copie.log" 2>&1 \
  || fail "La copie vers le bucket a échoué (journal non affiché). Vérifiez le nom du bucket, l'identifiant du compte Cloudflare et les droits de la clé (lecture et écriture sur ce bucket)."
echo "Copie envoyée dans le bucket : $key ($bytes octets)."

# 1. Présence et taille de l'objet.
size=$(s3 s3api head-object --bucket "$R2_BUCKET" --key "$key" --query ContentLength --output text 2> "$work/presence.log") \
  || fail "L'objet copié est introuvable dans le bucket."
[ "$size" = "$bytes" ] || fail "L'objet du bucket fait $size octets au lieu de $bytes."

# 2. Relu depuis le bucket, identique au fichier envoyé.
s3 s3 cp "s3://$R2_BUCKET/$key" "$work/relu.backup" --only-show-errors > "$work/relecture.log" 2>&1 \
  || fail "Impossible de relire l'objet depuis le bucket : la clé doit pouvoir lire et écrire dans ce bucket."
cmp -s "$file" "$work/relu.backup" || fail "La copie relue depuis le bucket diffère du fichier envoyé."
echo "1-2. Objet présent dans le bucket et relu identique au fichier envoyé."

# 3. Chiffré, et déchiffré par la phrase secrète (étiquette d'authentification d'AES-256-GCM : un octet changé est refusé).
[ "$(head -c 5 "$work/relu.backup")" != "PGDMP" ] || fail "La copie du bucket n'est pas chiffrée."
npm run --silent db:restore -- --check "$work/relu.backup" > "$work/controle.log" 2>&1 \
  || fail "La copie relue ne se déchiffre pas avec BACKUP_PASSPHRASE, ou elle est abîmée."
echo "3. Copie chiffrée, déchiffrée par la phrase secrète."

# 4. Restaurée dans une base neuve par un rôle sans droits de superutilisateur, puis comparée au manifeste.
psql=${PG_BIN:+$PG_BIN/}psql
suffix=$(date +%s)_$RANDOM
role=restaurateur_$suffix db=restauration_$suffix password=$(openssl rand -hex 16)
"$psql" -v ON_ERROR_STOP=1 -q -d postgres -c "create role $role login password '$password'" -c "create database $db owner $role" > "$work/base.log" 2>&1 \
  || fail "Impossible de créer la base neuve de la restauration (serveur PostgreSQL de PGHOST)."
if ! RESTORE_DATABASE_URL="postgres://$role:$password@${PGHOST:-localhost}:${PGPORT:-5432}/$db" \
  npm run --silent db:restore -- "$work/relu.backup" > "$work/restauration.log" 2>&1; then
  # Les différences (tables et nombres de lignes, jamais leur contenu) aident à comprendre l'échec.
  grep -E "^(- |Restauration)" "$work/restauration.log" | head -40 || true
  fail "La copie relue depuis le bucket ne se restaure pas à l'identique de la base sauvegardée."
fi
result=$(grep -E "^Restauration vérifiée" "$work/restauration.log" | tail -1)
echo "4. $result"
# La base et le rôle de l'essai ne servent plus (gardés en cas d'échec, pour comprendre).
"$psql" -q -d postgres -c "drop database $db" -c "drop role $role" > "$work/nettoyage.log" 2>&1 || echo "Base de l'essai non supprimée : $db."
note "## Sauvegarde prouvée" "" \
  "- Fichier \`$key\` ($bytes octets) copié dans le bucket, puis relu depuis le bucket : identique." \
  "- Chiffré, déchiffré par la phrase secrète." \
  "- $result"
