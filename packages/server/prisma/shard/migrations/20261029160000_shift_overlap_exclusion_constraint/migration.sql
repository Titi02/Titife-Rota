-- Rota Dual-Shard Database Migration: Shift Overlap Exclusion Constraint
-- Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.4 (FR-044, AC-SHIFT-1) & Section 14.6 (T-SHIFT-02)
-- Target: Shard Databases (Shard 0 & Shard 1)
--
-- NOTE: This migration is prepared but UNAPPLIED.
-- Do not run or deploy without explicit authorization.

-- 1. Enable btree_gist extension (required for scalar equality with range overlap &&)
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 2. Enforce non-overlapping active shifts per assignee and team using half-open time range [)
-- Half-open range [startsAt, endsAt) allows contiguous shifts (e.g. 09:00-17:00 and 17:00-21:00) without collision.
-- Partial predicate WHERE ("deletedAt" IS NULL) ensures soft-deleted shifts do not block new shifts.
ALTER TABLE "Shift"
ADD CONSTRAINT "no_overlapping_active_shifts"
EXCLUDE USING gist (
  "teamId" WITH =,
  "assigneeUserId" WITH =,
  tstzrange("startsAt", "endsAt", '[)') WITH &&
)
WHERE ("deletedAt" IS NULL);
