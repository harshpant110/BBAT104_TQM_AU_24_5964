-- Light/dark mode saved with the colour theme (null = the theme's own mode).
ALTER TABLE "users" ADD COLUMN "themeMode" TEXT;
ALTER TABLE "users"
ADD CONSTRAINT "users_theme_mode_check" CHECK ("themeMode" IN ('light', 'dark'));

-- Sessions ended with Sign out, refused until their token expires.
-- CreateTable
CREATE TABLE "revoked_sessions" (
    "userId" TEXT NOT NULL,
    "issuedAtMs" BIGINT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "revoked_sessions_pkey" PRIMARY KEY ("userId","issuedAtMs")
);

-- AddForeignKey
ALTER TABLE "revoked_sessions" ADD CONSTRAINT "revoked_sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
