#!/bin/sh
# Deploy (or update) Shadow Agent on your server. Run FROM YOUR PC in Git Bash, in the project folder:
#   sh scripts/deploy.sh <server-ip> <path-to-key.pem>
# Copies the backend code and .env, then rebuilds and restarts it with HTTPS (docker-compose.prod.yml).
# Run it again after every code change.
set -e

HOST="$1"
KEY="$2"
if [ -z "$HOST" ] || [ -z "$KEY" ]; then
  echo "Usage: sh scripts/deploy.sh <server-ip> <path-to-key.pem>"
  exit 1
fi
cd "$(dirname "$0")/.."

# Refuse to deploy with settings that only work on your PC.
val() { grep -E "^$1=" .env | head -1 | cut -d= -f2- | tr -d '\r'; }
[ -n "$(val DOMAIN)" ] || { echo "Set DOMAIN in .env first (e.g. api.yourdomain.com)."; exit 1; }
case "$(val PUBLIC_URL)" in
  https://*) ;;
  *) echo "Set PUBLIC_URL=https://$(val DOMAIN) in .env first."; exit 1 ;;
esac

# Keepalives so a quiet connection isn't dropped by mobile networks.
SSH="ssh -i $KEY -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=8 ubuntu@$HOST"

echo "== Copying code to $HOST"
# ~/shadow is private to your user (700) and .env is 600. The code files keep normal read permissions:
# the containers run as non-root users and must be able to read what is copied into their images.
tar czf - \
  --exclude='node_modules' --exclude='__pycache__' --exclude='server/dist' --exclude='.git' \
  .env .dockerignore Caddyfile docker-compose.prod.yml requirements.txt server worker shadow \
  | $SSH "mkdir -p ~/shadow && chmod 700 ~/shadow && tar xzf - -C ~/shadow && sed -i 's/\r$//' ~/shadow/.env ~/shadow/Caddyfile && chmod 600 ~/shadow/.env"

echo "== Building and starting on the server (first time takes 10-15 minutes)"
# The build runs on the server in the background (nohup), so a dropped connection can't stop it.
# Its log is ~/shadow/deploy.log; the last line becomes "DEPLOY_EXIT=<code>" when it ends.
# Images are built one at a time: building server and worker together runs a 2 GB server out of memory.
$SSH "cd ~/shadow && rm -f deploy.log && nohup sh -c 'C=\"docker compose -f docker-compose.prod.yml\"; \
  \$C build server && \$C build worker && \$C build compiler && \$C up -d --remove-orphans; \
  code=\$?; docker image prune -f >/dev/null 2>&1; echo DEPLOY_EXIT=\$code' > deploy.log 2>&1 < /dev/null &"

# Watch it, reconnecting if the connection drops.
while :; do
  sleep 20
  last=$($SSH "tail -n 1 ~/shadow/deploy.log" 2>/dev/null) || { echo "   (connection dropped, retrying)"; continue; }
  case "$last" in
    DEPLOY_EXIT=0) echo "   build finished"; break ;;
    DEPLOY_EXIT=*) echo "!! Build failed. Last lines of the log:"; $SSH "tail -n 40 ~/shadow/deploy.log"; exit 1 ;;
    *) echo "   ... $(echo "$last" | cut -c1-100)" ;;
  esac
done

echo "== Status"
$SSH "cd ~/shadow && docker compose -f docker-compose.prod.yml ps"
echo
echo "Check: https://$(val DOMAIN)/health  (the certificate can take a minute on the first start)"
