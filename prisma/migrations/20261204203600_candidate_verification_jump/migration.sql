-- AlterTable
ALTER TABLE "WorkerProfile" ADD COLUMN "birthDate" TEXT;
ALTER TABLE "WorkerProfile" ADD COLUMN "inn" TEXT;
ALTER TABLE "WorkerProfile" ADD COLUMN "jumpContractorId" TEXT;
ALTER TABLE "WorkerProfile" ADD COLUMN "medBookNumber" TEXT;
ALTER TABLE "WorkerProfile" ADD COLUMN "npdStatus" TEXT;
ALTER TABLE "WorkerProfile" ADD COLUMN "passportNumber" TEXT;
ALTER TABLE "WorkerProfile" ADD COLUMN "passportSeries" TEXT;

-- CreateTable
CREATE TABLE "CandidateCheck" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workerId" TEXT NOT NULL,
    "orgId" TEXT,
    "provider" TEXT NOT NULL,
    "trafficLight" TEXT NOT NULL,
    "passportValid" BOOLEAN,
    "innValid" BOOLEAN,
    "npdActive" BOOLEAN,
    "medBookValid" BOOLEAN,
    "openRisksCount" INTEGER NOT NULL DEFAULT 0,
    "summary" TEXT NOT NULL,
    "detailsJson" TEXT,
    "checkedById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CandidateCheck_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "CandidateCheck_workerId_createdAt_idx" ON "CandidateCheck"("workerId", "createdAt");

-- CreateIndex
CREATE INDEX "CandidateCheck_orgId_createdAt_idx" ON "CandidateCheck"("orgId", "createdAt");

