# Archived Paystack Migrations (Quarantined)

These two migration folders were permanently quarantined during INT-5/INT-6 because Paystack is inactive/discontinued and Rota operates exclusively on Flutterwave API v3 (`FLW_SECRET_KEY` test mode).

- `directory/20261125220000_add_provider_to_transaction_claim`
- `shard/20261125220000_add_provider_to_payment_attempt_and_subscription`

## Verification Before Archival (2026-12-09)
- Confirmed via read-only `_prisma_migrations` inspection that neither migration was ever applied to `rota_directory` (8 applied), `rota_shard_0` (6 applied), or `rota_shard_1` (6 applied).
- Moving them outside `prisma/*/migrations/` ensures `npm run --workspace=@rota/server db:migrate:deploy:all` and `prisma migrate status` operate cleanly against both existing local databases and fresh cloud PostgreSQL databases (Neon) with zero schema drift.
- Do **not** reintroduce these folders into `prisma/*/migrations/` unless Paystack multi-provider support is formally approved and added to `schema.prisma`.
