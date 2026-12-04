# Original Webhook Records

The optional staff app webhook route accepts only bounded, uncompressed UTF-8 JSON. It reads the signature and Content-Type values from the raw headers and rejects duplicates. The SDK verifies the HMAC before parsing or saving. Browser routes keep their origin and session checks. Never expose received bytes, headers, encryption keys or endpoint secrets.

Apply the versioned webhook migration with the migration runner before enabling the route. Events deduplicate in the inbox, and every accepted delivery attempt gets its own encrypted record with a fresh request ID in the encryption binding. Both records commit before the 202 response. JSON property order can differ between genuine replays, so compare parsed event identity only after verifying each original body's HMAC.

Use a dedicated sandbox endpoint and a separate read-only observer key, set in the optional `webhook` section of the workforce file. No value belongs in `VITE_*` or source control. Needs verification: the minimum SDK read permissions for your environment.

Each record expires after seven days, independent of inbox cleanup. The observation cache uses the `webhook_observations` table. `npm run db:cleanup` removes expired records and observations and keeps the inbox retention policy. No scheduled job is included; add reviewed scheduled cleanup, retention and access rules before production. Failed events stay saved and are set aside after five attempts. Workers lock the resource around the SDK read and cache update; events never grant authority or apply financial changes.

An audit can verify each original request at its recorded time, but the live route always enforces the normal current-time HMAC window. A missing original cannot be rebuilt or re-signed. Console replay is available only for failed or dead-letter deliveries, so a repeatable delivery-failure test needs a real transport fault after the app commits, not a forged event.
