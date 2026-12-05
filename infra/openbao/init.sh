#!/usr/bin/env sh
# OpenBao Transit bootstrap for HR-42 — idempotent.
#
# Enables the Transit engine, creates one named key per sensitive domain
# (salary/bank/tax/payslip/offer/pii), writes a least-privilege policy that
# grants ONLY encrypt+decrypt on those keys (no export, no read of key
# material), and provisions an AppRole the api logs in with.
#
# Run against an UNSEALED, authenticated OpenBao (BAO_ADDR + BAO_TOKEN set).
# Safe to re-run: every step is create-or-update.
#
# Usage (dev, root token):
#   BAO_ADDR=http://127.0.0.1:8200 BAO_TOKEN=dev-root-token sh infra/openbao/init.sh
#
# In prod the equivalent steps run once by an operator who holds the root/unseal
# material — NOT by app-DevOps (separation of duties).

set -eu

: "${BAO_ADDR:?set BAO_ADDR (e.g. http://127.0.0.1:8200)}"
: "${BAO_TOKEN:?set BAO_TOKEN (root or admin token)}"

# Prefer the bao CLI if present; else fall back to curl.
if command -v bao >/dev/null 2>&1; then
  CLI="bao"
elif command -v vault >/dev/null 2>&1; then
  CLI="vault"   # OpenBao ships a vault-compatible CLI in some images
else
  CLI=""
fi

export VAULT_ADDR="$BAO_ADDR" VAULT_TOKEN="$BAO_TOKEN"
export BAO_ADDR BAO_TOKEN

api_post() {
  # api_post <path> [json-body]
  _path="$1"; _body="${2:-}"
  if [ -n "$_body" ]; then
    curl -sf -X POST -H "X-Vault-Token: $BAO_TOKEN" -H 'content-type: application/json' \
      -d "$_body" "$BAO_ADDR/v1/$_path" >/dev/null
  else
    curl -sf -X POST -H "X-Vault-Token: $BAO_TOKEN" "$BAO_ADDR/v1/$_path" >/dev/null
  fi
}

echo "==> Enabling Transit engine (idempotent)"
# 'path already in use' is fine on re-run.
api_post "sys/mounts/transit" '{"type":"transit"}' 2>/dev/null || echo "    transit already enabled"

echo "==> Creating per-domain Transit keys"
# MUST stay in lockstep with the `CryptoField` union in
# apps/api/src/crypto/crypto.port.ts — every field in that union needs a
# transit key by the same name. The init.sh.test.sh guard test below
# fails CI if a field is added on one side and not the other.
for field in salary bank tax payslip offer pii llm; do
  api_post "transit/keys/$field" '{"type":"aes256-gcm96","exportable":false,"allow_plaintext_backup":false}' \
    && echo "    key: $field"
done

echo "==> Writing least-privilege policy 'hr-portal-transit'"
# encrypt + decrypt on every domain key; nothing else.
POLICY='{"policy":"path \"transit/encrypt/+\" { capabilities = [\"update\"] }\npath \"transit/decrypt/+\" { capabilities = [\"update\"] }"}'
api_post "sys/policies/acl/hr-portal-transit" "$POLICY"

echo "==> Enabling AppRole auth (idempotent)"
api_post "sys/auth/approle" '{"type":"approle"}' 2>/dev/null || echo "    approle already enabled"

echo "==> Creating AppRole 'hr-portal' (token TTL 1h, renewable)"
api_post "auth/approle/role/hr-portal" \
  '{"token_policies":["hr-portal-transit"],"token_ttl":"1h","token_max_ttl":"4h","secret_id_ttl":"0"}'

echo ""
echo "==> Done. To mint credentials for the api (run by the key operator):"
echo "    role_id:   ${CLI:+$CLI read} curl -H \"X-Vault-Token: \$BAO_TOKEN\" $BAO_ADDR/v1/auth/approle/role/hr-portal/role-id"
echo "    secret_id: curl -X POST -H \"X-Vault-Token: \$BAO_TOKEN\" $BAO_ADDR/v1/auth/approle/role/hr-portal/secret-id"
echo "    Put OPENBAO_ROLE_ID / OPENBAO_SECRET_ID in the api env (.env, not compose)."
