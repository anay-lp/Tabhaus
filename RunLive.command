#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
mkdir -p tests/eval/results
log="tests/eval/results/local-$(date +%Y%m%d-%H%M%S).log"
exec > >(tee "$log") 2>&1
# The extension needs a private Unix socket. Check it before any browser
# launch so a restricted session cannot trigger repeated crash dialogs.
node tests/eval/checkBridge.mjs
export TABHAUS_BROWSER="$(node -p "require('playwright').chromium.executablePath()")"
if [[ ! -x "$TABHAUS_BROWSER" ]]; then
  echo "Install the test browser with npx playwright install chromium"; exit 1
fi
export AB_MODEL="${AB_MODEL:-gemma4:26b-a4b-it-qat}"
export OLLAMA_HOST=127.0.0.1:11459
export AB_BASE_URL="http://$OLLAMA_HOST/v1"
export AB_PROXY_TOKEN=ollama
unset AB_SHARD AB_BROWSER
if curl -fsS "http://$OLLAMA_HOST/api/version" >/dev/null 2>&1; then
  echo "Local test port is already busy"; exit 1
fi
ollama serve >"${log:r}.ollama" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
for i in {1..30}; do
  if curl -fsS "http://$OLLAMA_HOST/api/version" >/dev/null 2>&1; then break; fi
  sleep 1
done
ollama show "$AB_MODEL" >/dev/null
npm run build
node --test tests/unit/offers.test.cjs
failed=0
node tests/eval/shippingFixture.mjs
if [[ ${1:-} == --shopping ]]; then
  AB_REPEAT_INVENTORY=1 TABHAUS_SHOW_RESEARCH=1 AB_VERIFY_TARGET=1 node tests/eval/inventory.mjs || failed=1
else
  AB_VERIFY_TARGET=1 node tests/eval/inventory.mjs || failed=1
fi
echo "Checking local model $AB_MODEL"
ollama run "$AB_MODEL" 'Reply with OK' || exit 1
export AB_REQUIRE_EVIDENCE=1
if [[ ${1:-} == --shopping ]]; then
  node tests/eval/realWorld.mjs --shopping || failed=1
  echo "Finished. Failure status $failed. Log $log"
  exit "$failed"
fi
node tests/eval/realWorld.mjs flight-bos-mia || failed=1
node tests/eval/realWorld.mjs product-airpods product-shoes rent car-f150-2023 || failed=1
node tests/eval/realWorld.mjs --wording || failed=1
echo "Finished. Failure status $failed. Log $log"
exit "$failed"
