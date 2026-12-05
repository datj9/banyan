#!/usr/bin/env bash
# Deploy latest main to the production server.
# Usage (from your local machine):
#   ./scripts/deploy.sh
# Or with a custom server:
#   SERVER=user@my-server.com ./scripts/deploy.sh

set -euo pipefail

SERVER="${SERVER:-server.example.com}"
REMOTE_DIR="${REMOTE_DIR:-~/apps/hr-portal}"
COMPOSE_FILE="compose.prod.yml"

echo "==> Deploying to $SERVER:$REMOTE_DIR"

ssh "$SERVER" bash -s << ENDSSH
set -euo pipefail

# BuildKit is required for --mount=type=cache and parallel stage builds.
export DOCKER_BUILDKIT=1
export COMPOSE_DOCKER_CLI_BUILD=1

echo "--- Entering $REMOTE_DIR"
cd $REMOTE_DIR

echo "--- Pulling latest main"
git fetch origin main
git checkout main
git reset --hard origin/main

echo "--- Building and restarting containers"
docker compose -f $COMPOSE_FILE pull --ignore-buildable
docker compose -f $COMPOSE_FILE build --parallel
docker compose -f $COMPOSE_FILE up -d --no-build --remove-orphans

echo "--- Waiting for api to be healthy (up to 90s)"
timeout 90 bash -c 'until docker compose -f $COMPOSE_FILE ps api | grep -qE "healthy|running"; do sleep 3; done' || true

echo "--- Running status check"
docker compose -f $COMPOSE_FILE ps

echo "==> Deploy done"
ENDSSH
