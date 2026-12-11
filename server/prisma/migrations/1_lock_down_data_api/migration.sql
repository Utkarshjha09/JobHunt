-- The app reaches the database only through its own server. On Supabase, close the public
-- Data API (anon / authenticated roles) over these tables: turn on row level security with
-- no policies, and drop any grants. The server connects as the tables' owner, which RLS
-- doesn't restrict. On a plain local Postgres the roles don't exist and only RLS is turned on.
-- New tables in later migrations: add `ALTER TABLE "X" ENABLE ROW LEVEL SECURITY;` there too.
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated';
  END IF;
END $$;
