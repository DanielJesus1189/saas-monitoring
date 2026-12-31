ALTER TABLE "Monitor"
    ADD COLUMN "enabled" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "nextCheckAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "Monitor_enabled_nextCheckAt_id_idx" ON "Monitor"("enabled", "nextCheckAt", "id");
