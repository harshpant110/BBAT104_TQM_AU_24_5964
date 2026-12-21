-- AlterTable
ALTER TABLE "users"
ADD COLUMN "themePreference" TEXT NOT NULL DEFAULT 'default-light';

-- Restrict stored values to the five supported colour themes.
ALTER TABLE "users"
ADD CONSTRAINT "users_theme_preference_check"
CHECK ("themePreference" IN ('default-light', 'midnight-dark', 'ocean-blue', 'emerald-green', 'violet'));
