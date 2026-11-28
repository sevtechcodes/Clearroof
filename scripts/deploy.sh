#!/usr/bin/env bash
# Build ClearRoof with Cloud Build and deploy it to Cloud Run.
#
#   PROJECT_ID=my-project REGION=europe-west3 ./scripts/deploy.sh
#
# The image is built from the committed code (git archive of HEAD), so uncommitted local changes and
# anything git-ignored (.env, data/reonic, runs/) never reach the build.
set -euo pipefail

: "${PROJECT_ID:?set PROJECT_ID}"
REGION="${REGION:-europe-west3}"
SERVICE=clearroof
BUCKET="${PROJECT_ID}-clearroof"
RUN_SA="clearroof-run@${PROJECT_ID}.iam.gserviceaccount.com"
SHA="$(git rev-parse --short=12 HEAD)"
IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/clearroof/${SERVICE}:${SHA}"

say() { printf '\n\033[1;34m▸ %s\033[0m\n' "$*"; }
gcloud config set project "$PROJECT_ID" >/dev/null

[ -z "$(git status --porcelain -- server web package.json package-lock.json Dockerfile)" ] ||
  echo "⚠ Uncommitted changes in app files are NOT deployed (building ${SHA})."

say "Building ${IMAGE} with Cloud Build"
SRC="$(mktemp -d)"
trap 'rm -rf "$SRC"' EXIT
git archive HEAD | tar -x -C "$SRC"
gcloud builds submit "$SRC" --tag "$IMAGE" --region "$REGION" --quiet

say "Deploying to Cloud Run (${REGION})"
gcloud run deploy "$SERVICE" \
  --image "$IMAGE" \
  --region "$REGION" \
  --service-account "$RUN_SA" \
  --allow-unauthenticated \
  --port 8080 \
  --cpu 1 --memory 1Gi \
  --no-cpu-throttling \
  --min-instances 1 --max-instances 1 \
  --timeout 900 \
  --set-env-vars "NODE_ENV=production,GEMINI_MODEL=gemini-4-hydrogen,STORAGE_BUCKET=${BUCKET}" \
  --set-secrets "GEMINI_API_KEY=gemini-api-key:latest,TAVILY_API_KEY=tavily-api-key:latest,GRADIUM_API_KEY=gradium-api-key:latest,VONAGE_API_KEY=vonage-api-key:latest,VONAGE_API_SECRET=vonage-api-secret:latest,ACCESS_CODE=access-code:latest,SESSION_SECRET=session-secret:latest" \
  --labels "app=clearroof,commit=${SHA}" \
  --quiet

URL="$(gcloud run services describe "$SERVICE" --region "$REGION" --format 'value(status.url)')"
say "Smoke test"
curl -fsS "${URL}/api/auth/me" && echo
echo "Live: ${URL}"
