#!/usr/bin/env bash
# Live proof of "paid by default" on Stellar testnet. Deploys a fresh contract unless CONTRACT is set. Takes ~3 minutes.
# Uses local stellar keys: velo-payer (client), velo-merchant (lead), velo-treasury (subcontractor), velo-notrust (cannot hold USDC), velo-arbiter.
set -euo pipefail
cd "$(dirname "$0")/../contract"
NET=testnet
addr() { stellar keys address "$1"; }
ISSUER=${USDC_ASSET_ISSUER:-$(addr velo-issuer)}
TOKEN=$(stellar contract id asset --asset "USDC:$ISSUER" --network $NET)
WASM=target/wasm32v1-none/release/velo_jobs.wasm
ERR=$(mktemp)
# Retries connection failures, but never once the transaction may have been sent: a second "fund" would lock money twice.
retry() {
  local i
  for i in 1 2 3 4 5 6; do
    "$@" 2>"$ERR" && return 0
    grep -q "Sending transaction" "$ERR" && return 1
    grep -qiE "client error|connect|timed out|dns" "$ERR" || return 1
    sleep 5
  done
  return 1
}
fail() { echo "FAIL $1"; cat "$ERR"; exit 1; }
if [ -z "${CONTRACT:-}" ]; then
  CONTRACT=$(retry stellar contract deploy --wasm $WASM --source velo-payer --network $NET -- --token "$TOKEN" --arbiter "$(addr velo-arbiter)") || fail deploy
fi
echo "contract $CONTRACT"
call() { local who=$1; shift; retry stellar contract invoke --id "$CONTRACT" --source "$who" --network $NET --send=yes -- "$@"; }
# An expected refusal must come from the contract (error code), not from the network.
refused() { local code=$1 label=$2; shift 2; if call "$@" >/dev/null; then fail "$label: was allowed"; fi; grep -q "Error(Contract, #$code)" "$ERR" || fail "$label: wrong error"; echo "ok   $label"; }
bal() { curl -sf --retry 5 --retry-all-errors -m 15 "https://horizon-testnet.stellar.org/accounts/$(addr "$1")" | python3 -c "import sys,json;print(next((b['balance'] for b in json.load(sys.stdin)['balances'] if b.get('asset_issuer')=='$ISSUER'),'no trustline'))"; }
show() { echo "  client $(bal velo-payer) | lead $(bal velo-merchant) | sub $(bal velo-treasury)"; }
fund() { # subcontractor key
  call velo-payer fund --client "$(addr velo-payer)" --terms "$(printf "Logo design $RANDOM$RANDOM $(date +%s)" | shasum -a 256 | cut -d' ' -f1)" \
    --payees "[[\"$(addr velo-merchant)\",\"15000000\"],[\"$(addr "$1")\",\"5000000\"]]" --deliver_secs 86400 --review_secs 60 | tr -d '"'
}

echo "before";                                   show
A=$(fund velo-treasury) || fail fund;            echo "ok   job $A: client locked 2.00 USDC"; show
refused 3 "can't release before delivery" velo-payer release --id "$A"
call velo-merchant deliver --id "$A" >/dev/null || fail deliver; echo "ok   lead delivered; 60s review clock running, client says nothing"
call velo-merchant refund --id "$A" --by "$(addr velo-merchant)" >/dev/null || fail "lead consent"; echo "ok   lead alone tries to give the money back"
refused 4 "can't release during the review window" velo-merchant release --id "$A"
B=$(fund velo-notrust) || fail fund;             echo "ok   job $B: one payee has no USDC trustline"
sleep 60
call velo-notrust release --id "$A" >/dev/null || fail release; echo "ok   silence paid everyone, triggered by an account that isn't part of the job"; show
call velo-payer approve --id "$B" >/dev/null || fail approve
retry stellar contract invoke --id "$CONTRACT" --source velo-payer --network $NET --send=no -- get --id "$B" | python3 -c "
import sys,json; s=[x['paid'] for x in json.load(sys.stdin)['shares']]; assert s==[True,False],s; print('ok   lead paid; the blocked share stays claimable')"; show
echo "JOBS LIVE CHECK PASSED"
