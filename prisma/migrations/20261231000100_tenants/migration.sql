BEGIN;

CREATE TABLE "Tenant" (
    "slug" TEXT NOT NULL,
    CONSTRAINT "Tenant_pkey" PRIMARY KEY ("slug")
);

INSERT INTO "Tenant" ("slug") VALUES ('default');

ALTER TABLE "Monitor" ADD COLUMN "tenantSlug" TEXT;
UPDATE "Monitor" SET "tenantSlug" = 'default';
ALTER TABLE "Monitor" ALTER COLUMN "tenantSlug" SET NOT NULL;
ALTER TABLE "Monitor" ADD CONSTRAINT "Monitor_tenantSlug_fkey" FOREIGN KEY ("tenantSlug") REFERENCES "Tenant"("slug") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "Monitor_tenantSlug_name_key" ON "Monitor"("tenantSlug", "name");
DROP INDEX "Monitor_name_key";

COMMIT;
