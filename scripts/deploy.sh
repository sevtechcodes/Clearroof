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
# Public OAuth client id for "Sign in with Google" (not a secret). Read from the environment or .env.
GOOGLE_CLIENT_ID="${GOOGLE_CLIENT_ID:-$({ grep -E '^GOOGLE_CLIENT_ID=' .env 2>/dev/null || true; } | head -1 | cut -d= -f2- | tr -d '\r ')}"
ALLOWED_EMAILS="${ALLOWED_EMAILS:-}"
[ -n "$GOOGLE_CLIENT_ID" ] || echo "⚠ GOOGLE_CLIENT_ID is empty: the deployed app will have NO login."
IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/clearroof/${SERVICE}:${SHA}"

say() { printf '\n\033[1;34m▸ %s\033[0m\n' "$*"; }
gcloud config set project "$PROJECT_ID" >/dev/null

[ -z "$(git status --porcelain -- server web package.json package-lock.json Dockerfile)" ] ||
  echo "⚠ Uncommitted changes in app files are NOT deployed (building ${SHA})."

# F13 drawings are optional: only wired in when its secret exists (created by gcp-setup.sh).
F13_SECRET=""
gcloud secrets describe f13-api-key >/dev/null 2>&1 && F13_SECRET=",F13_API_KEY=f13-api-key:latest"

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
  --set-env-vars "^|^NODE_ENV=production|GEMINI_MODEL=gemini-4-hydrogen|STORAGE_BUCKET=${BUCKET}|GOOGLE_CLIENT_ID=${GOOGLE_CLIENT_ID}|ALLOWED_EMAILS=${ALLOWED_EMAILS}" \
  --set-secrets "GEMINI_API_KEY=gemini-api-key:latest,TAVILY_API_KEY=tavily-api-key:latest,GRADIUM_API_KEY=gradium-api-key:latest,SESSION_SECRET=session-secret:latest${F13_SECRET}" \
  --labels "app=clearroof,commit=${SHA}" \
  --quiet

URL="$(gcloud run services describe "$SERVICE" --region "$REGION" --format 'value(status.url)')"
say "Smoke test"
curl -fsS "${URL}/api/auth/me" && echo
echo "Live: ${URL}"
