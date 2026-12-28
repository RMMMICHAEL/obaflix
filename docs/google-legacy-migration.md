# Google sign-in: legacy account migration (draft, not enabled)

## Goal
A consumer Gmail user with a pre-existing public Obaflix account should use the native Google picker and enter the same account without a password challenge. Keep the existing internal user ID, subscriptions, history and favorites. New and already-linked Google accounts continue their existing paths.

## Evidence
The Google native endpoint recorded four HTTP 403 responses with vincular_exige_senha on 2026-11-28. The picker and server Google identity validation succeeded. The refusal is an application policy, not an OAuth registration problem.

Google documents authoritative Gmail ownership in https://developers.google.com/identity/gsi/web/guides/verify-google-id-token . This proves present mailbox ownership, not legitimacy of credentials issued by Obaflix before that verification. Legacy registration stores no durable verified-email timestamp.

## Candidate policy
Only a server-verified consumer Gmail identity, exact normalized address, regular public user, no existing Google identity, and a legacy password account is eligible. Do not merge Gmail aliases or privileged accounts. The pure policy in googleLegacyMigrationPolicy.ts does not grant a session or perform a write. Existing production resolver is unchanged.

## Required before enabling the automatic migration
- Introduce a durable credential generation/version shared by the account, credentials and issued sessions. Inventory web, desktop handoff, Android, TV access and refresh flows; reject stale generations and enforce fresh account state at issuance and validation. Do not rely on rolling JWT iat or a temporary Redis cutoff alone.
- Preserve the user ID and business records. In an atomic, race-safe account transition verify the exact existing account state and unique Google identity, replace untrusted password credentials, invalidate older sessions, paired-device refresh credentials and outstanding enrollment/recovery intents as appropriate. Avoid invalidating newly authorized Google sessions. Keep Google identity immutable except through separately verified recovery. Do not log secrets or personal data.
- Explain that the old password may need to be re-established through verified recovery and other devices may need reauthentication. Never silently merge different accounts, reset privileged accounts, or discard payments or user history.
- Validate existing credential issuance races, password reset/activation, TV refresh and desktop one-time tickets, concurrent Google requests, deletion and rollback. Use isolated staging and synthetic accounts; exercise real Android picker and session creation with a licensed test account only.
- Keep automatic linking disabled until integration tests and security review pass. Production deployment and any changes to real credentials require separate authorization.

The explicit password-confirmed linking route in this draft PR is an independent fallback, not a replacement for the controls above.


## Implementation status: groundwork (not active)
- Desktop handoff retains the source authentication timestamp and checks revocation before exchange.
- TV approvals retain the source authentication timestamp and recheck revocation before delivery.
- Proposed additive database columns User.credentialVersion and TvRefreshToken.credentialVersion initialize to zero; no production migration has been applied.
- The generation comparison and migration transition contract have unit tests. The atomic persistence adapter and all generation-aware issuance and validation paths must be completed before invoking the migration. Password-reset and activation links must be bound to the current generation as well.


## Preview implementation
The shared web/native resolver can now invoke a serializable Prisma transition after the existing Google validation and legacy-password refusal. It preserves the internal user ID, sets the unique Google subject, invalidates the unverified password, increments the durable credential generation and revokes older TV refresh tokens in the same transaction. The existing explicit linking and recovery flows remain available.
The new resolver requires VERCEL_ENV=preview, OBAFLIX_AMBIENTE=teste, OBAFLIX_CREDENTIAL_VERSION_ENFORCED=true and OBAFLIX_GOOGLE_LEGACY_MIGRATION_ENABLED=true. These flags are not authorization to use production data: verify an isolated database first. Production is intentionally blocked in code. Do not disable generation enforcement after a migrated account exists. Complete CI, real PostgreSQL transaction testing, security review, and isolated Android/web end-to-end tests before authorizing any production rollout. No flags or database changes have been applied.

The preview gate also reuses ambienteTesteIsolado and verifies the _ObaflixAmbiente marker inside the same write transaction. The transaction tests use an in-memory repository; real PostgreSQL validation remains required.
