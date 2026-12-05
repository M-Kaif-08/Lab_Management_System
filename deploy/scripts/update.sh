#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_DIR="$(cd "$DEPLOY_DIR/.." && pwd)"

cd "$DEPLOY_DIR"

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

COMPOSE_ARGS=()
if [ "${INSTALLATION_MODE:-local}" = "vps" ]; then
  COMPOSE_ARGS=(-f docker-compose.yml -f docker-compose.override.vps.yml)
fi

echo "Updating Laboratory Management System..."
git -C "$REPO_DIR" pull --ff-only origin main

echo "Rebuilding and restarting containers..."
docker compose "${COMPOSE_ARGS[@]}" up -d --build

echo "Update complete. Current services:"
docker compose "${COMPOSE_ARGS[@]}" ps
