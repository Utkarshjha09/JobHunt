-- Raising a user's token_version signs out every device (used on password change).
ALTER TABLE "users" ADD COLUMN "token_version" INTEGER NOT NULL DEFAULT 0;
