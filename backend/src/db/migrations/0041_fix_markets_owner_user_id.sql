DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'markets' AND column_name = 'owner_user_id'
  ) THEN
    ALTER TABLE "markets" ALTER COLUMN "owner_user_id" DROP NOT NULL;
  END IF;
END $$;
