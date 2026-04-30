#!/bin/sh
set -eu

forbidden='agentdsg|Daniel|1657166287|AGENTMAIL_API_KEY|OPENAI_API_KEY=.*[A-Za-z0-9]'

if grep -R -n -E "$forbidden" . \
  --exclude-dir=.git \
  --exclude=package-lock.json \
  --exclude=check-no-personal-data.sh; then
  echo "Found personal or secret-looking data. Remove it before sharing." >&2
  exit 1
fi

echo "No personal-data markers found."
