# Workforce Webhooks

The staff app has an optional webhook route that accepts XKOVA sandbox deliveries and then reads the affected resource through the SDK. An event never authorizes a staff action or counts as settlement. PostgreSQL tests cover the route and worker with signed synthetic deliveries.

## Contents

- [Configuration](#configuration)
- [Delivery and Recovery](#delivery-and-recovery)
- [Token Events](#token-events)
- [Before You Rely on It](#before-you-rely-on-it)

## Configuration

Set `webhook.secret` in the workforce file to the endpoint's signing secret, and `webhook.observerApiKey` to a separate read-only sandbox key, different from the staff key. The tenant and workspace in the file must match; a startup SDK workspace read checks both and that the workspace is a sandbox. Do not add an ID conversion to work around a mismatch.

Set up an endpoint in the Console that reaches a public HTTPS address you own and forwards the original bytes and the `XKOVA-Webhook-Signature` header unchanged to `POST /api/webhooks/xkova`. XKOVA cannot reach `localhost` directly. Do not forward browser cookies or staff proofs. Subscribe only to the event names in `apps/api/src/sandbox/events.ts`.

The filters use the treasury transfer events cancelled, drafted, executed, ready_to_execute, signed, confirmed and failed, and the tokenization operation events confirmed and failed. The worker needs the SDK reads `workspaces.retrieve`, `treasury.getTransfer` and `tokenization.getOperation`.

For `tokenization.getOperation`, assign the observer key a role containing `token.read` and select the `token` scope. Verify those grants in the Console key preview. Include the read grant required by `treasury.getTransfer` if subscribing to treasury events. Live read-only token operation access requires the corresponding XKOVA deployment.

## Delivery and Recovery

- The raw-body HMAC is checked before parsing and before the event ID is saved. The route returns 202 only after the insert commits.
- Browser origin and CSRF checks still apply to browser routes; they do not authenticate webhooks.
- Each inbox row encrypts the original body and signature together, with the namespace and event ID as associated data. These bytes and headers never appear in responses, screenshots or logs.
- A worker locks each resource while it reads XKOVA and updates the encrypted observation. Event balances and authority are never applied, so late or reordered events lead to a fresh read rather than an old status.
- The worker drains on shutdown. Failed processing rolls back, is counted, and is set aside after five attempts; investigate it without automatic financial retries.
- Observations use the `webhook_observations` table. Each accepted delivery has its own encrypted `webhook_receipts` record with a seven-day expiry. `npm run db:cleanup` removes expired observations and receipts and processed inbox entries older than seven days. No scheduler is included; add reviewed scheduled cleanup and access rules before production. See [original webhook records](webhook-original-receipts.md).

## Token Events

Token events declare `customer_token_id` optional, but the operation read needs both the token and operation IDs. An event without a token ID stays saved and unprocessed; the app does not guess. Check that your environment always sends the token ID, or add an exact local binding, before relying on this path.

## Before You Rely on It

Run the static and build checks and the PostgreSQL tests: signature time-window rejection, workspace binding, commit before 202, duplicate IDs, worker rollback, retry limits, restart and reordered events. Then, optionally, send real deliveries and use Console replay through the app. Keep sanitized endpoint, delivery and replay screenshots, never body, header or secret values. A separate receiver or a hand-signed fixture does not test the app.

The delivery API exposes the parsed payload and delivery metadata, not the original bytes or signature. A private audit may verify the encrypted original request at its recorded time and compare its payload with the Console view. That audit never relaxes the live time window or rebuilds a missing header. Replay can update the same delivery ID, so identify attempts by delivery ID, attempt count and delivery time.
