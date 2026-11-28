#!/usr/bin/env bash
# One-time Google Cloud setup for ClearRoof.
#
#   PROJECT_ID=my-project REGION=europe-west3 GITHUB_REPO=owner/repo ./scripts/gcp-setup.sh
#
# Creates (idempotent):
#   - APIs: Cloud Run, Artifact Registry, Secret Manager, Cloud Storage, IAM credentials
#   - Artifact Registry repository for the container image
#   - private Cloud Storage bucket <project>-clearroof (visits, photos, private sample data)
#   - Secret Manager secrets from .env (values are piped, never printed), plus a generated
#     access code and session secret
#   - service account clearroof-run: what the app runs as (bucket + secrets only)
#   - service account clearroof-deploy: what GitHub Actions deploys as
#   - Workload Identity Federation for GitHub Actions, restricted to GITHUB_REPO (no JSON keys)
# Then prints the GitHub repository variables to set.
set -euo pipefail

: "${PROJECT_ID:?set PROJECT_ID}"
REGION="${REGION:-europe-west3}"
: "${GITHUB_REPO:?set GITHUB_REPO, e.g. owner/repo}"
BUCKET="${PROJECT_ID}-clearroof"
RUN_SA="clearroof-run@${PROJECT_ID}.iam.gserviceaccount.com"
DEPLOY_SA="clearroof-deploy@${PROJECT_ID}.iam.gserviceaccount.com"
POOL="github"
PROVIDER="clearroof"
ENV_FILE="${ENV_FILE:-.env}"

say() { printf '\n\033[1;34m▸ %s\033[0m\n' "$*"; }

gcloud config set project "$PROJECT_ID" >/dev/null
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"

say "Enabling APIs"
gcloud services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com \
  storage.googleapis.com iamcredentials.googleapis.com sts.googleapis.com cloudresourcemanager.googleapis.com

say "Artifact Registry repository"
gcloud artifacts repositories describe clearroof --location "$REGION" >/dev/null 2>&1 ||
  gcloud artifacts repositories create clearroof --repository-format docker --location "$REGION" \
    --description "ClearRoof container images"

say "Private Cloud Storage bucket gs://${BUCKET}"
gcloud storage buckets describe "gs://${BUCKET}" >/dev/null 2>&1 ||
  gcloud storage buckets create "gs://${BUCKET}" --location "$REGION" --uniform-bucket-level-access --public-access-prevention

say "Service accounts"
gcloud iam service-accounts describe "$RUN_SA" >/dev/null 2>&1 ||
  gcloud iam service-accounts create clearroof-run --display-name "ClearRoof (Cloud Run runtime)"
gcloud iam service-accounts describe "$DEPLOY_SA" >/dev/null 2>&1 ||
  gcloud iam service-accounts create clearroof-deploy --display-name "ClearRoof (GitHub deploy)"

# Runtime: read/write its own bucket only.
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" --member "serviceAccount:${RUN_SA}" \
  --role roles/storage.objectAdmin >/dev/null

# Deploy: push images, deploy Cloud Run, act as the runtime account.
for role in roles/run.admin roles/artifactregistry.writer; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" --member "serviceAccount:${DEPLOY_SA}" --role "$role" \
    --condition None >/dev/null
done
gcloud iam service-accounts add-iam-policy-binding "$RUN_SA" --member "serviceAccount:${DEPLOY_SA}" \
  --role roles/iam.serviceAccountUser >/dev/null

say "Secrets (values come from ${ENV_FILE}; nothing is printed)"
env_value() { grep -E "^$1=" "$ENV_FILE" | head -1 | cut -d= -f2- | tr -d '\r'; }
put_secret() { # name value
  local name="$1" value="$2"
  [ -z "$value" ] && { echo "  - $name: no value, skipped"; return; }
  gcloud secrets describe "$name" >/dev/null 2>&1 || gcloud secrets create "$name" --replication-policy automatic >/dev/null
  printf '%s' "$value" | gcloud secrets versions add "$name" --data-file=- >/dev/null
  gcloud secrets add-iam-policy-binding "$name" --member "serviceAccount:${RUN_SA}" \
    --role roles/secretmanager.secretAccessor >/dev/null
  echo "  ✓ $name"
}
put_secret gemini-api-key "$(env_value GEMINI_API_KEY)"
put_secret tavily-api-key "$(env_value TAVILY_API_KEY)"
put_secret gradium-api-key "$(env_value GRADIUM_API_KEY)"
put_secret vonage-api-key "$(env_value VONAGE_API_KEY)"
put_secret vonage-api-secret "$(env_value VONAGE_API_SECRET)"
ACCESS_CODE_VALUE="$(env_value ACCESS_CODE)"
if [ -z "$ACCESS_CODE_VALUE" ]; then
  ACCESS_CODE_VALUE="clearroof-$(openssl rand -hex 3)"
  printf '\nACCESS_CODE=%s\n' "$ACCESS_CODE_VALUE" >>"$ENV_FILE"
  echo "  (generated a demo access code and saved it to ${ENV_FILE})"
fi
put_secret access-code "$ACCESS_CODE_VALUE"
if ! gcloud secrets describe session-secret >/dev/null 2>&1; then
  put_secret session-secret "$(openssl rand -base64 48)"
else
  echo "  ✓ session-secret (kept)"
fi

say "Private sample data → gs://${BUCKET}/data/ (not in the repo or image)"
if [ -d data/reonic ]; then
  gcloud storage rsync --recursive --exclude 'cases/.*|.*last-result\.json$' data/reonic "gs://${BUCKET}/data/reonic" >/dev/null
  echo "  ✓ data/reonic synced"
fi

say "Workload Identity Federation for ${GITHUB_REPO}"
gcloud iam workload-identity-pools describe "$POOL" --location global >/dev/null 2>&1 ||
  gcloud iam workload-identity-pools create "$POOL" --location global --display-name "GitHub Actions"
gcloud iam workload-identity-pools providers describe "$PROVIDER" --workload-identity-pool "$POOL" --location global >/dev/null 2>&1 ||
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" --workload-identity-pool "$POOL" --location global \
    --issuer-uri "https://token.actions.githubusercontent.com" \
    --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
    --attribute-condition "assertion.repository == '${GITHUB_REPO}' && assertion.ref == 'refs/heads/main'"
gcloud iam service-accounts add-iam-policy-binding "$DEPLOY_SA" --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/attribute.repository/${GITHUB_REPO}" >/dev/null

PROVIDER_NAME="projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/providers/${PROVIDER}"
say "Done. Set these GitHub repository variables (Settings → Secrets and variables → Actions → Variables):"
cat <<VARS
  GCP_PROJECT_ID   = ${PROJECT_ID}
  GCP_REGION       = ${REGION}
  GCP_WIF_PROVIDER = ${PROVIDER_NAME}
  GCP_DEPLOY_SA    = ${DEPLOY_SA}
VARS
