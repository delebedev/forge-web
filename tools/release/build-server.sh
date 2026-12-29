#!/usr/bin/env bash
# Compiles the product server for the host, or for the Bun target given as $1.
# A release archive carries this directory as server/
set -euo pipefail
out=server/build/install/server
rm -rf "$out"
# bun build --compile can leave its temporary executable in the working directory.
trap 'rm -f ./.*.bun-build' EXIT
bun build --compile ${1:+"--target=$1"} server/main.ts --outfile "$out/bin/server"
