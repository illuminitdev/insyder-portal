DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'market_accounts' AND column_name = 'added_by'
  ) THEN
    ALTER TABLE "market_accounts" ALTER COLUMN "added_by" DROP NOT NULL;
  END IF;
END $$;
