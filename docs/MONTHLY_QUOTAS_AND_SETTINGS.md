# Monthly consumer quota — migration experiment

## Implemented on `feat/shared-capability-migration-poc`

Paid consumer keys configured in `SYNDAMORPH_POC_CONSUMER_KEYS_JSON` must specify `monthlyUsdLimit` (positive, up to USD 1,000). The backend performs a conservative per-request token-cost preflight, then reserves the estimated maximum amount in a durable, per-consumer, per-UTC-month JSONL journal. The quota is checked for all three paid AI inference endpoints.

**Guarantee:** If the request exceeds the consumer's remaining monthly reserved allowance, it returns `429 consumer_quota_exceeded` before calling any AI provider. Consumers cannot increase their limits through API requests.

**Conservative behavior:** Reservation is irreversible for this POC, including failed upstream requests. It tracks budget **committed to attempts**, not actual provider invoices. This deliberately avoids unsafe quota refunds for ambiguous paid executions. A separate write-ahead request claim prevents reusing the same request ID. Files must survive restart/deployment.

**Concurrent processes:** A per-consumer filesystem mkdir lock serializes quota updates. Lock contention, stale locks, corrupted journals, or unavailable storage fail closed. This assumes a shared persistent filesystem with reliable exclusive-create semantics; it is **not a distributed quota design**, and an operator must manually handle stale locks.

**Limits:** No reservation settlement/refund, cross-datacenter coordination, provider billing reconciliation, quota administration UI or durable per-job output replay. The production SyndaMorph budget cutoff (80% of configured job maximum) still belongs to the WordPress orchestration layer; this backend cap is an independent consumer safeguard.

## Independent provider settings

`GET /api/capabilities/ai/settings` returns backend-selected provider, model, configured/enabled status, presence of credential (boolean), allowed per-call budget and reference pricing without requiring a live provider model discovery request. The existing `GET /api/capabilities/ai/catalog` remains the live discovery route. Both require `catalog:read` scope.

All tests are local/offline and make no billable requests. POC `main`, the actual SyndaMorph repo, and live Plesk services remain unchanged.
