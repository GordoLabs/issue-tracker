#!/bin/sh
# Runs `docker compose` for the development stack with its secrets decrypted
# into the environment by SOPS. Arguments go to docker compose:
#
#   tenants/issue-tracker/deploy/compose.sh up -d --build --wait
#
# Your age key is read from SOPS_AGE_KEY_FILE, or ~/.config/sops/age/keys.txt.
# Its public key must be a recipient in /.sops.yaml.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
export SOPS_AGE_KEY_FILE="${SOPS_AGE_KEY_FILE:-$HOME/.config/sops/age/keys.txt}"
export COMPOSE_FILE="$here/compose.yaml"
# sops takes the command as one string, so quote each argument back into it.
command="docker compose"
for argument in "$@"; do
	command="$command '$(printf %s "$argument" | sed "s/'/'\\\\''/g")'"
done
exec sops exec-env "$here/secrets.dev.enc.env" "$command"
