#!/usr/bin/env bash
# BASE — build & run. Needs JDK 21+. No other dependencies.
# Optional env: PORT=8080 TCP_PORT=9091 DATA_DIR=data
#   OPENROUTER_API_KEY=... (free AI via OpenRouter; or put it in .env; BASE_MODELS=a,b,c to override the model chain)
#   COMPOSIO_API_KEY=...   (pull from GitHub/Notion/Drive/Slack/Gmail via Composio; COMPOSIO_USER_ID=base)
#   GITHUB_TOKEN=...       (private repos)   BASE_ALLOW_LOCAL=0 (disable local-folder sources)
set -e
cd "$(dirname "$0")"
mkdir -p out data
javac -d out src/base/*.java
exec java -cp out base.Server
