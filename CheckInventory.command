#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
mkdir -p tests/eval/results
exec > >(tee "tests/eval/results/inventory-$(date +%Y%m%d-%H%M%S).log") 2>&1
node tests/eval/checkBridge.mjs
export TABHAUS_BROWSER="$(node -p "require('playwright').chromium.executablePath()")"
export TABHAUS_INVENTORY_AUDIT=1
export AB_VERIFY_TARGET=1
export AB_REPEAT_INVENTORY=1
work=$(mktemp -d "$PWD/tests/eval/results/check.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
node_modules/.bin/tsc -p tsconfig.main.json --outDir "$work/dist-service"
mkdir -p "$work/tests/eval"
cp tests/eval/{inventory,shippingFixture}.mjs "$work/tests/eval/"
node "$work/tests/eval/shippingFixture.mjs"
export TABHAUS_SHOW_RESEARCH=1
echo "Checking live products in a temporary visible browser. Windows close automatically."
node "$work/tests/eval/inventory.mjs"
