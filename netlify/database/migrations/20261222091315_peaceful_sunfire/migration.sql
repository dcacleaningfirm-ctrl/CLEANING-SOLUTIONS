-- Snapshot baseline only: no schema change.
-- The follow-up, customer type, commercial and onboarding objects in db/schema.ts
-- were already created by earlier hand-written migrations that had no Drizzle
-- snapshot, so Drizzle generated them again here and the deploy failed with
-- "relation already exists". The snapshot beside this file records them.
SELECT 1;
