ALTER TABLE "Monitor"
    ADD COLUMN "intervalSeconds" INTEGER NOT NULL DEFAULT 60,
    ADD COLUMN "timeoutMs" INTEGER NOT NULL DEFAULT 5000,
    ADD COLUMN "failureThreshold" INTEGER NOT NULL DEFAULT 3,
    ADD CONSTRAINT "Monitor_intervalSeconds_bounds" CHECK ("intervalSeconds" BETWEEN 5 AND 86400),
    ADD CONSTRAINT "Monitor_timeoutMs_bounds" CHECK ("timeoutMs" BETWEEN 100 AND 10000),
    ADD CONSTRAINT "Monitor_failureThreshold_bounds" CHECK ("failureThreshold" BETWEEN 1 AND 100);

CREATE INDEX "Incident_openedAt_id_idx" ON "Incident"("openedAt", "id");
