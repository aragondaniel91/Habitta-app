#!/usr/bin/env bash
# Recovers one deleted or damaged document from an encrypted object archive (BDR).
#
# Step 1 (always, isolated): decrypt the archive locally, extract the one object and verify it
# against the checksum the database recorded when it was uploaded. Nothing is written to R2.
#
#   ARCHIVE=objects-20261213.tar.gz.enc OBJECT_KEY=maintenance/<id> EXPECTED_SHA256=<sha> \
#   BACKUP_ENCRYPTION_PASSPHRASE=... scripts/recovery/restore-object.sh
#
# Step 2 (production, only with an AUTHORIZED documents recovery request in Super Admin):
#
#   ... APPLY=true RECOVERY_REQUEST=REC-XXXXXXXX CONFIRM=RESTORE-OBJECT \
#       API_URL=https://api.mihabitta.com SUPER_ADMIN_TOKEN=<session token> \
#       scripts/recovery/restore-object.sh
#
# sends the verified object to the Worker (POST /v1/platform/recovery/objects/restore). The
# reference alone authorizes nothing: the database checks, for that Super Admin session, that the
# request exists, is for documents, is authorized, was authorized less than 7 days ago, and that
# the key is a kept document of the request's condominium; only bytes matching the checksum the
# database recorded are written. The write is a conditional create in R2 (If-None-Match: *): an
# existing object is never replaced, not even by two restores at once. If the storage does not
# answer, nothing is written again; the result says whether it is safe to retry. Record the
# execution in the recovery request afterwards.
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
: "${API_URL:?API_URL (the Habitta API) is required to write}"
: "${SUPER_ADMIN_TOKEN:?SUPER_ADMIN_TOKEN (a Super Admin session) is required to write}"
# Never an unconditional write: the Worker creates the object only if the key is empty.
status="$(curl -sS -o "$work/result.json" -w '%{http_code}' -X POST \
  -H "Authorization: Bearer ${SUPER_ADMIN_TOKEN}" -H 'Content-Type: application/octet-stream' \
  --data-binary "@recovered/$(basename "$OBJECT_KEY")" \
  "${API_URL%/}/v1/platform/recovery/objects/restore?reference=${RECOVERY_REQUEST}&key=$(python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1],safe=""))' "$OBJECT_KEY")" \
  || echo 000)"
cat "$work/result.json" 2>/dev/null; echo
case "$status" in
  201) echo "Restored ${OBJECT_KEY} for ${RECOVERY_REQUEST}. Record the execution in Super Admin." ;;
  200) echo "The same document is already at ${OBJECT_KEY}; nothing was written." ;;
  409) echo "Refused: see the reason above (an existing object is never replaced)." >&2; exit 1 ;;
  000) echo "No answer from the API: check the key before retrying (the write is conditional)." >&2; exit 1 ;;
  *) echo "Not restored (HTTP ${status}). Nothing is retried automatically." >&2; exit 1 ;;
esac
