#!/bin/bash
cd "$(dirname "$0")"
echo "Starting ASTROPRISMA Terminal on http://127.0.0.1:3141 ..."
(sleep 1 && open "http://127.0.0.1:3141") &
exec node astroprisma-app/server.mjs
