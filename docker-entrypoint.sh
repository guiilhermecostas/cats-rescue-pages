#!/bin/sh
# Prepara o disco persistente (/var/data) e inicia o servidor sem privilégios de root.
set -e
: "${DATA_DIR:=/var/data/data}" "${SITES_DIR:=/var/data/sites}"
mkdir -p "$DATA_DIR" "$SITES_DIR"

# Primeira subida: copia as páginas que já existiam. Só uma vez: páginas excluídas depois não "ressuscitam".
MARK="$(dirname "$SITES_DIR")/.seeded"
if [ ! -f "$MARK" ] && [ -d /app/seed/sites ]; then
  cp -a /app/seed/sites/. "$SITES_DIR"/
  touch "$MARK"
fi

chown -R node:node "$DATA_DIR" "$SITES_DIR"
chmod 700 "$DATA_DIR"
exec setpriv --reuid=node --regid=node --init-groups node /app/server.mjs
