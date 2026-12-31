#!/usr/bin/env bash
# Keeps the "Get test USDC" button working: the test issuer offers 1 billion test USDC at 1,000 per test XLM.
# Run it again after a testnet reset. Does nothing while an offer is still open. Uses the local stellar key velo-issuer.
set -euo pipefail
ISSUER=$(stellar keys address velo-issuer)
OPEN=$(curl -sf --retry 5 --retry-all-errors -m 15 "https://horizon-testnet.stellar.org/accounts/$ISSUER/offers" | python3 -c "import sys,json;print(sum(float(o['amount']) for o in json.load(sys.stdin)['_embedded']['records']))")
if python3 -c "import sys;sys.exit(0 if $OPEN > 1000000 else 1)"; then echo "offer open: $OPEN test USDC left"; exit 0; fi
stellar tx new manage-sell-offer --source velo-issuer --network testnet --selling "USDC:$ISSUER" --buying native --amount 10000000000000000 --price 1:1000
echo "offer posted"
