CREATE TABLE "Incident" (
    "id" SERIAL NOT NULL,
    "monitorId" INTEGER NOT NULL,
    "openedAt" TIMESTAMPTZ(3) NOT NULL,
    "resolvedAt" TIMESTAMPTZ(3),
    CONSTRAINT "Incident_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Incident_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "Check_monitorId_id_idx" ON "Check"("monitorId", "id");
CREATE INDEX "Incident_monitorId_openedAt_idx" ON "Incident"("monitorId", "openedAt");
CREATE UNIQUE INDEX "Incident_one_open_per_monitor" ON "Incident"("monitorId") WHERE "resolvedAt" IS NULL;
