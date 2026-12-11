#!/bin/sh
# Apply database migrations, then start the API.
set -e
PRISMA=./node_modules/.bin/prisma
if ! out=$($PRISMA migrate deploy 2>&1); then
  echo "$out"
  if echo "$out" | grep -q "P3005"; then
    # The database was created by an older version with `prisma db push`.
    # Its tables already match the first migration, so record that migration as applied and carry on.
    echo "Existing database found: marking 0_init as applied."
    $PRISMA migrate resolve --applied 0_init
    $PRISMA migrate deploy
  else
    exit 1
  fi
else
  echo "$out"
fi
exec node dist/index.js
