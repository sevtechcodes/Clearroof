#!/usr/bin/env bash
# One-time Google Cloud setup for ClearRoof.
#
#   PROJECT_ID=my-project REGION=europe-west3 ./scripts/gcp-setup.sh
#
# Works with an account that has editor + Cloud Run / Secret Manager / Storage admin rights
# (no project-wide IAM changes needed). Creates, idempotently:
#   - Artifact Registry repository for the container image
#   - private Cloud Storage bucket <project>-clearroof (visits, photos, private sample data)
#   - service account clearroof-run: what the app runs as. It gets access to exactly that bucket
#     and exactly the app's secrets (resource-level bindings, least privilege)
#   - Secret Manager secrets from .env (values are piped, never printed), plus a generated
#     demo access code and session secret
#   - private sample data (data/reonic) copied to the bucket, never into the repo or image
set -euo pipefail

: "${PROJECT_ID:?set PROJECT_ID}"
REGION="${REGION:-europe-west3}"
BUCKET="${PROJECT_ID}-clearroof"
RUN_SA="clearroof-run@${PROJECT_ID}.iam.gserviceaccount.com"
ENV_FILE="${ENV_FILE:-.env}"
SECRETS=(gemini-api-key tavily-api-key gradium-api-key vonage-api-key vonage-api-secret access-code session-secret)

say() { printf '\n\033[1;34m▸ %s\033[0m\n' "$*"; }
gcloud config set project "$PROJECT_ID" >/dev/null

say "APIs"
gcloud services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com \
  cloudbuild.googleapis.com iam.googleapis.com storage.googleapis.com

say "Artifact Registry repository (${REGION})"
gcloud artifacts repositories describe clearroof --location "$REGION" >/dev/null 2>&1 ||
  gcloud artifacts repositories create clearroof --repository-format docker --location "$REGION" \
    --description "ClearRoof container images"

say "Private Cloud Storage bucket gs://${BUCKET}"
gcloud storage buckets describe "gs://${BUCKET}" >/dev/null 2>&1 ||
  gcloud storage buckets create "gs://${BUCKET}" --location "$REGION" --uniform-bucket-level-access --public-access-prevention

say "Runtime service account"
gcloud iam service-accounts describe "$RUN_SA" >/dev/null 2>&1 ||
  gcloud iam service-accounts create clearroof-run --display-name "ClearRoof (Cloud Run runtime)"
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" --member "serviceAccount:${RUN_SA}" \
  --role roles/storage.objectAdmin >/dev/null
echo "  ✓ clearroof-run can read/write gs://${BUCKET} only"

say "Secrets (values come from ${ENV_FILE}; nothing is printed)"
# "|| true": a key that is not in the file yet is fine (set -e would otherwise stop the script).
env_value() { { grep -E "^$1=" "$ENV_FILE" || true; } | head -1 | cut -d= -f2- | tr -d '\r'; }
put_secret() { # name value
  local name="$1" value="$2"
  gcloud secrets describe "$name" >/dev/null 2>&1 || gcloud secrets create "$name" --replication-policy automatic >/dev/null
  if [ -n "$value" ]; then
    printf '%s' "$value" | gcloud secrets versions add "$name" --data-file=- >/dev/null
    echo "  ✓ $name"
  elif ! gcloud secrets versions list "$name" --limit 1 --format='value(name)' | grep -q .; then
    # Cloud Run needs every referenced secret to have a version; an empty marker disables the feature.
    printf ' ' | gcloud secrets versions add "$name" --data-file=- >/dev/null
    echo "  - $name: no value in ${ENV_FILE} yet (feature disabled until set)"
  else
    echo "  ✓ $name (kept)"
  fi
  gcloud secrets add-iam-policy-binding "$name" --member "serviceAccount:${RUN_SA}" \
    --role roles/secretmanager.secretAccessor >/dev/null
}
put_secret gemini-api-key "$(env_value GEMINI_API_KEY)"
put_secret tavily-api-key "$(env_value TAVILY_API_KEY)"
put_secret gradium-api-key "$(env_value GRADIUM_API_KEY)"
put_secret vonage-api-key "$(env_value VONAGE_API_KEY)"
put_secret vonage-api-secret "$(env_value VONAGE_API_SECRET)"

ACCESS_CODE_VALUE="$(env_value DEPLOY_ACCESS_CODE)"
if [ -z "$ACCESS_CODE_VALUE" ]; then
  ACCESS_CODE_VALUE="clearroof-$(openssl rand -hex 3)"
  printf '\n# Demo access code (first login factor on the deployed app)\nDEPLOY_ACCESS_CODE=%s\n' "$ACCESS_CODE_VALUE" >>"$ENV_FILE"
  echo "  (generated a demo access code and saved it to ${ENV_FILE} as DEPLOY_ACCESS_CODE)"
fi
put_secret access-code "$ACCESS_CODE_VALUE"
if gcloud secrets versions list session-secret --limit 1 --format='value(name)' 2>/dev/null | grep -q .; then
  gcloud secrets add-iam-policy-binding session-secret --member "serviceAccount:${RUN_SA}" \
    --role roles/secretmanager.secretAccessor >/dev/null
  echo "  ✓ session-secret (kept)"
else
  put_secret session-secret "$(openssl rand -base64 48)"
fi

say "Private sample data → gs://${BUCKET}/data/ (never in the repo or the image)"
if [ -d data/reonic ]; then
  gcloud storage rsync --recursive --exclude '.*last-result\.json$|^triage\.json$' data/reonic "gs://${BUCKET}/data/reonic" >/dev/null
  echo "  ✓ data/reonic synced"
fi

say "Setup done. Deploy with: PROJECT_ID=${PROJECT_ID} REGION=${REGION} ./scripts/deploy.sh"
