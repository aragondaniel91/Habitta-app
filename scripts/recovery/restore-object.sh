#!/usr/bin/env bash
# Recovers one deleted or damaged document from an encrypted object archive (BDR).
#
# Step 1 (always, isolated): decrypt the archive locally, extract the one object and verify it
# against the checksum the database recorded when it was uploaded. Nothing is written to R2.
#
#   ARCHIVE=objects-20261213.tar.gz.enc OBJECT_KEY=maintenance/<id> EXPECTED_SHA256=<sha> \
#   BACKUP_ENCRYPTION_PASSPHRASE=... scripts/recovery/restore-object.sh
#
# Step 2 (production, only with an AUTHORIZED recovery request in Super Admin):
#
#   ... APPLY=true RECOVERY_REQUEST=REC-XXXXXXXX CONFIRM=RESTORE-OBJECT scripts/recovery/restore-object.sh
#
# uploads the verified object back to the same key with Wrangler. It refuses when the checksum does
# not match, when the key is not one of Habitta's document prefixes, or when the object still
# exists (a damaged object must be moved aside by the operator first, so nothing is overwritten
# by accident). Record the result in the recovery request afterwards.
set -euo pipefail

: "${ARCHIVE:?ARCHIVE (local .tar.gz.enc) is required}"
: "${OBJECT_KEY:?OBJECT_KEY is required}"
: "${EXPECTED_SHA256:?EXPECTED_SHA256 (from the database record) is required}"
: "${BACKUP_ENCRYPTION_PASSPHRASE:?BACKUP_ENCRYPTION_PASSPHRASE is required}"
BUCKET="${BUCKET:-habitta-payment-proofs-prod}"

case "$OBJECT_KEY" in
  payments/* | community-documents/* | maintenance/* | expenses/* | announcements/* | \
  governance/* | requests/*) ;;
  *) echo "Refusing: ${OBJECT_KEY%%/*}/ is not a Habitta document prefix." >&2; exit 2 ;;
esac
[[ "$OBJECT_KEY" != *..* && "$OBJECT_KEY" != /* ]] || { echo "Refusing an unsafe key." >&2; exit 2; }
[[ "$EXPECTED_SHA256" =~ ^[0-9a-f]{64}$ ]] || { echo "EXPECTED_SHA256 must be 64 hex characters." >&2; exit 2; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
umask 077

openssl enc -d -aes-256-cbc -pbkdf2 -iter 250000 -pass env:BACKUP_ENCRYPTION_PASSPHRASE \
  -in "$ARCHIVE" -out "$work/archive.tar.gz"
tar -xzf "$work/archive.tar.gz" -C "$work" manifest.sha256 inventory.tsv
(cd "$work" && sha256sum -c --quiet manifest.sha256 --ignore-missing)
tar -xzf "$work/archive.tar.gz" -C "$work" "objects/${OBJECT_KEY}" || {
  echo "The object is not in this archive. Try an older one." >&2
  exit 1
}
actual="$(sha256sum "$work/objects/${OBJECT_KEY}" | cut -d' ' -f1)"
if [[ "$actual" != "$EXPECTED_SHA256" ]]; then
  echo "Checksum mismatch: the archived object is not the one the database recorded." >&2
  exit 1
fi
mkdir -p recovered
cp "$work/objects/${OBJECT_KEY}" "recovered/$(basename "$OBJECT_KEY")"
echo "Verified: recovered/$(basename "$OBJECT_KEY") matches the recorded checksum."

if [[ "${APPLY:-false}" != "true" ]]; then
  echo "Isolated step done. Nothing was written to R2."
  exit 0
fi
[[ "${CONFIRM:-}" == "RESTORE-OBJECT" ]] || { echo "Set CONFIRM=RESTORE-OBJECT to write to production." >&2; exit 2; }
[[ "${RECOVERY_REQUEST:-}" =~ ^REC-[A-Z0-9]{8}$ ]] || {
  echo "RECOVERY_REQUEST must be the reference of an authorized request (REC-XXXXXXXX)." >&2
  exit 2
}
if pnpm --filter @habitta/api exec wrangler r2 object get "${BUCKET}/${OBJECT_KEY}" --remote \
  --file "$work/existing" >/dev/null 2>&1; then
  echo "Refusing: an object already exists at this key. Move it aside first (it is evidence)." >&2
  exit 1
fi
pnpm --filter @habitta/api exec wrangler r2 object put "${BUCKET}/${OBJECT_KEY}" --remote \
  --file "recovered/$(basename "$OBJECT_KEY")"
echo "Restored ${OBJECT_KEY} for ${RECOVERY_REQUEST}. Record the execution in Super Admin."
