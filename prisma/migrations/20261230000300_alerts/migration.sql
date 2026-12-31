CREATE TYPE "AlertEvent" AS ENUM ('OPENED', 'RESOLVED');

CREATE TABLE "Alert" (
    "id" UUID NOT NULL,
    "incidentId" INTEGER NOT NULL,
    "event" "AlertEvent" NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMPTZ(3),
    CONSTRAINT "Alert_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Alert_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "Alert_incidentId_event_key" ON "Alert"("incidentId", "event");
CREATE INDEX "Alert_sentAt_nextAttemptAt_idx" ON "Alert"("sentAt", "nextAttemptAt");
