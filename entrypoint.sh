#!/bin/bash
set -e

echo "======================================"
echo "Starting Hochciv Multiplayer Server"
echo "======================================"

# The game ships with this repository (HochCiv/, HochCiv-v114/, HochCiv-v113/, HochCiv-v112/, HochCiv-v108/, HochCiv-v107/); the
# server serves it straight from there (utils/game-page.js). No download, no git, no build.

# Database migrations, as the owner role (MIGRATION_DATABASE_URL). The server itself only gets the
# app role, which can read and write rows but not change the schema – and never sees the owner's
# password (docs/reference/database.md).
node scripts/migrate.js

echo "Starting Node.js server..."
exec env -u MIGRATION_DATABASE_URL node server.js
