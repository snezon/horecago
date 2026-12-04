-- DropIndex
DROP INDEX "Review_shiftId_authorId_key";

-- CreateTable
CREATE TABLE "Department" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Department_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PositionGrade" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orgId" TEXT NOT NULL,
    "positionId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "serviceName" TEXT,
    "baseHourlyRate" INTEGER NOT NULL,
    "urgentMultiplier" REAL NOT NULL DEFAULT 2.5,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PositionGrade_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PositionGrade_positionId_fkey" FOREIGN KEY ("positionId") REFERENCES "Position" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "HotelAgencyLink" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "clientOrgId" TEXT NOT NULL,
    "agencyOrgId" TEXT NOT NULL,
    "contractNumber" TEXT,
    "contractDate" TEXT,
    "commissionPct" REAL NOT NULL DEFAULT 3.0,
    "vatRate" INTEGER NOT NULL DEFAULT 22,
    "paymentDays" INTEGER NOT NULL DEFAULT 14,
    "priority" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "HotelAgencyLink_clientOrgId_fkey" FOREIGN KEY ("clientOrgId") REFERENCES "Org" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "HotelAgencyLink_agencyOrgId_fkey" FOREIGN KEY ("agencyOrgId") REFERENCES "Org" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WorkerOrgClearance" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orgId" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "sbStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "sbReviewedAt" DATETIME,
    "sbReviewedById" TEXT,
    "sbExpiresAt" DATETIME,
    "listStatus" TEXT NOT NULL DEFAULT 'NONE',
    "gradeNote" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "WorkerOrgClearance_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WorkerOrgClearance_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Application" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shiftId" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "agencyId" TEXT,
    "quotedHourlyRate" INTEGER,
    "initiator" TEXT NOT NULL DEFAULT 'WORKER',
    "message" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "outcome" TEXT,
    "outcomeAt" DATETIME,
    "checkedInAt" DATETIME,
    "checkedOutAt" DATETIME,
    "actualMinutes" INTEGER,
    "lateMinutes" INTEGER NOT NULL DEFAULT 0,
    "supervisorConfirmedAt" DATETIME,
    "supervisorRating" INTEGER,
    "supervisorNote" TEXT,
    "payoutChannel" TEXT NOT NULL DEFAULT 'AGENCY',
    "payoutStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Application_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Application_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Application_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Org" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Application" ("createdAt", "id", "initiator", "message", "outcome", "outcomeAt", "shiftId", "status", "workerId") SELECT "createdAt", "id", "initiator", "message", "outcome", "outcomeAt", "shiftId", "status", "workerId" FROM "Application";
DROP TABLE "Application";
ALTER TABLE "new_Application" RENAME TO "Application";
CREATE INDEX "Application_agencyId_status_idx" ON "Application"("agencyId", "status");
CREATE UNIQUE INDEX "Application_shiftId_workerId_key" ON "Application"("shiftId", "workerId");
CREATE TABLE "new_Membership" (
    "userId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "permissions" TEXT NOT NULL DEFAULT '[]',
    "department" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("userId", "orgId"),
    CONSTRAINT "Membership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Membership_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Membership" ("createdAt", "orgId", "role", "userId") SELECT "createdAt", "orgId", "role", "userId" FROM "Membership";
DROP TABLE "Membership";
ALTER TABLE "new_Membership" RENAME TO "Membership";
CREATE INDEX "Membership_orgId_idx" ON "Membership"("orgId");
CREATE TABLE "new_Org" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "legalName" TEXT,
    "inn" TEXT,
    "kpp" TEXT,
    "okpo" TEXT,
    "address" TEXT,
    "edoId" TEXT,
    "plan" TEXT NOT NULL DEFAULT 'FREE',
    "city" TEXT,
    "cityKey" TEXT,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "new_Org" ("city", "cityKey", "createdAt", "id", "inn", "legalName", "name", "type", "verified") SELECT "city", "cityKey", "createdAt", "id", "inn", "legalName", "name", "type", "verified" FROM "Org";
DROP TABLE "Org";
ALTER TABLE "new_Org" RENAME TO "Org";
CREATE TABLE "new_Shift" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "hrId" TEXT NOT NULL,
    "orgId" TEXT,
    "departmentId" TEXT,
    "gradeId" TEXT,
    "positionId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "payment" INTEGER NOT NULL,
    "hourlyRate" INTEGER,
    "isUrgent" BOOLEAN NOT NULL DEFAULT false,
    "visibility" TEXT NOT NULL DEFAULT 'PUBLIC',
    "paymentNote" TEXT,
    "shiftStart" DATETIME NOT NULL,
    "shiftEnd" DATETIME NOT NULL,
    "address" TEXT NOT NULL,
    "headcount" INTEGER NOT NULL DEFAULT 1,
    "hiredCount" INTEGER NOT NULL DEFAULT 0,
    "kind" TEXT NOT NULL DEFAULT 'HOURLY',
    "workHoursPerDay" INTEGER,
    "paysTravel" BOOLEAN NOT NULL DEFAULT false,
    "providesMeal" BOOLEAN NOT NULL DEFAULT false,
    "providesLodging" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "city" TEXT,
    "cityKey" TEXT,
    "metro" TEXT,
    "requireMedBook" BOOLEAN NOT NULL DEFAULT false,
    "requireWorkPermit" BOOLEAN NOT NULL DEFAULT false,
    "autoHire" BOOLEAN NOT NULL DEFAULT false,
    "autoHireWindowMin" INTEGER NOT NULL DEFAULT 180,
    "autoHireDecideAt" DATETIME,
    "autoHireDoneAt" DATETIME,
    CONSTRAINT "Shift_hrId_fkey" FOREIGN KEY ("hrId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Shift_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Shift_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Shift_gradeId_fkey" FOREIGN KEY ("gradeId") REFERENCES "PositionGrade" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Shift_positionId_fkey" FOREIGN KEY ("positionId") REFERENCES "Position" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Shift" ("address", "autoHire", "autoHireDecideAt", "autoHireDoneAt", "autoHireWindowMin", "city", "cityKey", "createdAt", "description", "headcount", "hiredCount", "hrId", "id", "kind", "metro", "payment", "paymentNote", "paysTravel", "positionId", "providesLodging", "providesMeal", "requireMedBook", "requireWorkPermit", "shiftEnd", "shiftStart", "status", "title", "workHoursPerDay") SELECT "address", "autoHire", "autoHireDecideAt", "autoHireDoneAt", "autoHireWindowMin", "city", "cityKey", "createdAt", "description", "headcount", "hiredCount", "hrId", "id", "kind", "metro", "payment", "paymentNote", "paysTravel", "positionId", "providesLodging", "providesMeal", "requireMedBook", "requireWorkPermit", "shiftEnd", "shiftStart", "status", "title", "workHoursPerDay" FROM "Shift";
DROP TABLE "Shift";
ALTER TABLE "new_Shift" RENAME TO "Shift";
CREATE INDEX "Shift_shiftStart_idx" ON "Shift"("shiftStart");
CREATE INDEX "Shift_status_shiftStart_idx" ON "Shift"("status", "shiftStart");
CREATE INDEX "Shift_cityKey_idx" ON "Shift"("cityKey");
CREATE INDEX "Shift_orgId_shiftStart_idx" ON "Shift"("orgId", "shiftStart");
CREATE INDEX "Shift_visibility_status_shiftStart_idx" ON "Shift"("visibility", "status", "shiftStart");
CREATE INDEX "Shift_autoHire_autoHireDoneAt_autoHireDecideAt_idx" ON "Shift"("autoHire", "autoHireDoneAt", "autoHireDecideAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "Department_orgId_idx" ON "Department"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "Department_orgId_name_key" ON "Department"("orgId", "name");

-- CreateIndex
CREATE INDEX "PositionGrade_orgId_idx" ON "PositionGrade"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "PositionGrade_orgId_positionId_name_key" ON "PositionGrade"("orgId", "positionId", "name");

-- CreateIndex
CREATE INDEX "HotelAgencyLink_clientOrgId_active_idx" ON "HotelAgencyLink"("clientOrgId", "active");

-- CreateIndex
CREATE INDEX "HotelAgencyLink_agencyOrgId_active_idx" ON "HotelAgencyLink"("agencyOrgId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "HotelAgencyLink_clientOrgId_agencyOrgId_key" ON "HotelAgencyLink"("clientOrgId", "agencyOrgId");

-- CreateIndex
CREATE INDEX "WorkerOrgClearance_orgId_sbStatus_idx" ON "WorkerOrgClearance"("orgId", "sbStatus");

-- CreateIndex
CREATE INDEX "WorkerOrgClearance_orgId_listStatus_idx" ON "WorkerOrgClearance"("orgId", "listStatus");

-- CreateIndex
CREATE UNIQUE INDEX "WorkerOrgClearance_orgId_workerId_key" ON "WorkerOrgClearance"("orgId", "workerId");

-- CreateIndex
CREATE UNIQUE INDEX "Review_shiftId_authorId_subjectId_key" ON "Review"("shiftId", "authorId", "subjectId");

