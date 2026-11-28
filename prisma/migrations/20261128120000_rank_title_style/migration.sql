-- ACH-13: the style a member's rank titles read in (design system §37.1).
-- Null until the member chooses; contracts' rankTitleStyleFor then decides
-- from their sex and whether it is shown to everyone. Nothing is backfilled.
-- Idempotent, because production runs migrate deploy on every deploy.
DO $$ BEGIN
  CREATE TYPE "RankTitleStyle" AS ENUM ('MASCULINE', 'FEMININE', 'NEUTRAL');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "rankTitleStyle" "RankTitleStyle";
