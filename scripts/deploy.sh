#!/usr/bin/env bash
# First deploy of RackTwin, in order, stopping at the first step that fails.
#
#   npm run deploy -- your-site.atlassian.net
#
# Log in once before running this:  npm run forge -- login
# The Forge CLI is run under Node 22 through npx, so the Node on this machine
# does not have to be a version the CLI accepts.
set -euo pipefail

cd "$(dirname "$0")/.."

SITE="${1:-}"
PLACEHOLDER_ID="00000000-0000-0000-0000-000000000000"

forge() {
  npx -y -p node@22 -p @forge/cli -c "forge $*"
}

step() {
  printf '\n== %s ==\n' "$1"
}

if [ -z "$SITE" ]; then
  echo "Usage: npm run deploy -- your-site.atlassian.net" >&2
  exit 2
fi
SITE="${SITE#https://}"
SITE="${SITE%%/*}"

step "Checking the Forge login"
if ! forge whoami; then
  echo "Not logged in. Run: npm run forge -- login" >&2
  exit 1
fi

step "Running the offline checks"
npm run check

if grep -q "$PLACEHOLDER_ID" manifest.yml; then
  step "Registering the app (this writes your app id into manifest.yml)"
  forge register RackTwin
  if grep -q "$PLACEHOLDER_ID" manifest.yml; then
    echo "manifest.yml still has the placeholder app id, so registration did not finish." >&2
    exit 1
  fi
else
  step "App already registered, skipping forge register"
fi

step "Running the full Forge lint"
forge lint

step "Deploying to the development environment"
forge deploy --non-interactive -e development

step "Installing on Jira at $SITE"
forge install --non-interactive --confirm-scopes --upgrade -e development --site "$SITE" --product jira \
  || forge install --non-interactive --confirm-scopes -e development --site "$SITE" --product jira

step "Installing on Confluence at $SITE"
forge install --non-interactive --confirm-scopes --upgrade -e development --site "$SITE" --product confluence \
  || forge install --non-interactive --confirm-scopes -e development --site "$SITE" --product confluence

step "Done"
echo "Open a Jira project on https://$SITE and choose RackTwin in the project sidebar."
echo "If a step above printed an error, copy it as is: the live calls have not run before this."
