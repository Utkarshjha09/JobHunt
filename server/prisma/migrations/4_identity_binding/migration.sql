ALTER TABLE "users" ADD COLUMN "google_subject" TEXT, ADD COLUMN "gmail_connect_verifier" TEXT;
CREATE UNIQUE INDEX "users_google_subject_key" ON "users"("google_subject");
CREATE INDEX "tasks_user_id_created_at_idx" ON "tasks"("user_id", "created_at");
ALTER TABLE "companies" ADD COLUMN "hr_email_approved" BOOLEAN NOT NULL DEFAULT false;
-- Require a fresh sign-in after removing the legacy email-based account linking.
UPDATE "users" SET "token_version" = "token_version" + 1;
