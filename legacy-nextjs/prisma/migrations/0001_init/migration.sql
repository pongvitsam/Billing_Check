-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('ADMIN', 'USER');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'USER',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "projects" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "fullName" TEXT NOT NULL DEFAULT '',
    "contractNo" TEXT NOT NULL DEFAULT '',
    "customerContractNo" TEXT NOT NULL DEFAULT '',
    "company" TEXT NOT NULL DEFAULT '',
    "customer" TEXT NOT NULL DEFAULT '',
    "peaNexusPhase" TEXT NOT NULL DEFAULT '',
    "lifeYears" INTEGER NOT NULL DEFAULT 20,
    "vatPercent" DECIMAL(6,3) NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_terms" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "peaSharePct" DECIMAL(7,4) NOT NULL,
    "companySharePct" DECIMAL(7,4) NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tariffs" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "effectiveFrom" DATE NOT NULL,
    "onPeak" DECIMAL(12,4) NOT NULL,
    "offPeak" DECIMAL(12,4) NOT NULL,
    "holiday" DECIMAL(12,4) NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tariffs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_rates" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "siteId" TEXT,
    "effectiveFrom" DATE NOT NULL,
    "paidOnPeak" DECIMAL(12,4) NOT NULL,
    "paidOffPeak" DECIMAL(12,4) NOT NULL,
    "paidHoliday" DECIMAL(12,4) NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sites" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "code" TEXT NOT NULL DEFAULT '',
    "name" TEXT NOT NULL,
    "peaRegion" TEXT NOT NULL DEFAULT '',
    "kwp" DECIMAL(12,3),
    "tariffType" TEXT NOT NULL DEFAULT '',
    "serviceStart" DATE NOT NULL,
    "firstPeriod" TEXT NOT NULL,
    "readDay" INTEGER NOT NULL DEFAULT 21,
    "degradationPct" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "sortOrder" INTEGER NOT NULL DEFAULT 100,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "meters" (
    "id" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "meterNo" TEXT NOT NULL,
    "installedAt" DATE NOT NULL,
    "removedAt" DATE,
    "initOnPeak" DECIMAL(16,4),
    "initOffPeak" DECIMAL(16,4),
    "initHoliday" DECIMAL(16,4),
    "sortOrder" INTEGER NOT NULL DEFAULT 100,
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "meters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "readings" (
    "id" TEXT NOT NULL,
    "meterId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "onPeak" DECIMAL(16,4) NOT NULL,
    "offPeak" DECIMAL(16,4) NOT NULL,
    "holiday" DECIMAL(16,4) NOT NULL,
    "isReset" BOOLEAN NOT NULL DEFAULT false,
    "oldFinalOnPeak" DECIMAL(16,4),
    "oldFinalOffPeak" DECIMAL(16,4),
    "oldFinalHoliday" DECIMAL(16,4),
    "newStartOnPeak" DECIMAL(16,4),
    "newStartOffPeak" DECIMAL(16,4),
    "newStartHoliday" DECIMAL(16,4),
    "prevOverrideOnPeak" DECIMAL(16,4),
    "prevOverrideOffPeak" DECIMAL(16,4),
    "prevOverrideHoliday" DECIMAL(16,4),
    "note" TEXT NOT NULL DEFAULT '',
    "createdBy" TEXT NOT NULL DEFAULT '',
    "updatedBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "readings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bills" (
    "id" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "readDate" DATE,
    "companyDocNo" TEXT NOT NULL DEFAULT '',
    "companyKwh" DECIMAL(16,4),
    "companyAmount" DECIMAL(14,2),
    "anomalyConfirmed" BOOLEAN NOT NULL DEFAULT false,
    "anomalyNote" TEXT NOT NULL DEFAULT '',
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "verifiedBy" TEXT NOT NULL DEFAULT '',
    "verifiedAt" TIMESTAMP(3),
    "note" TEXT NOT NULL DEFAULT '',
    "updatedBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "forecast_years" (
    "id" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "yearNo" INTEGER NOT NULL,
    "kwh" DECIMAL(16,4) NOT NULL,
    "baht" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "forecast_years_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "forecast_overrides" (
    "id" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "monthNo" INTEGER NOT NULL,
    "kwh" DECIMAL(16,4) NOT NULL,
    "baht" DECIMAL(14,2),
    "note" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "forecast_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "username" TEXT NOT NULL DEFAULT '',
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '',
    "oldValue" JSONB,
    "newValue" JSONB,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settings" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");

-- CreateIndex
CREATE UNIQUE INDEX "projects_code_key" ON "projects"("code");

-- CreateIndex
CREATE UNIQUE INDEX "project_terms_projectId_effectiveFrom_key" ON "project_terms"("projectId", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "tariffs_effectiveFrom_key" ON "tariffs"("effectiveFrom");

-- CreateIndex
CREATE INDEX "project_rates_projectId_effectiveFrom_idx" ON "project_rates"("projectId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "sites_projectId_idx" ON "sites"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "meters_meterNo_key" ON "meters"("meterNo");

-- CreateIndex
CREATE INDEX "meters_siteId_idx" ON "meters"("siteId");

-- CreateIndex
CREATE INDEX "readings_period_idx" ON "readings"("period");

-- CreateIndex
CREATE UNIQUE INDEX "readings_meterId_period_key" ON "readings"("meterId", "period");

-- CreateIndex
CREATE INDEX "bills_period_idx" ON "bills"("period");

-- CreateIndex
CREATE UNIQUE INDEX "bills_siteId_period_key" ON "bills"("siteId", "period");

-- CreateIndex
CREATE UNIQUE INDEX "forecast_years_siteId_yearNo_key" ON "forecast_years"("siteId", "yearNo");

-- CreateIndex
CREATE UNIQUE INDEX "forecast_overrides_siteId_monthNo_key" ON "forecast_overrides"("siteId", "monthNo");

-- CreateIndex
CREATE INDEX "audit_log_entity_entityId_idx" ON "audit_log"("entity", "entityId");

-- CreateIndex
CREATE INDEX "audit_log_at_idx" ON "audit_log"("at");

-- AddForeignKey
ALTER TABLE "project_terms" ADD CONSTRAINT "project_terms_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_rates" ADD CONSTRAINT "project_rates_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_rates" ADD CONSTRAINT "project_rates_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sites" ADD CONSTRAINT "sites_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meters" ADD CONSTRAINT "meters_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "readings" ADD CONSTRAINT "readings_meterId_fkey" FOREIGN KEY ("meterId") REFERENCES "meters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bills" ADD CONSTRAINT "bills_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "forecast_years" ADD CONSTRAINT "forecast_years_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "forecast_overrides" ADD CONSTRAINT "forecast_overrides_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

