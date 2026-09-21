-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Shift" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "hrId" TEXT NOT NULL,
    "positionId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "payment" INTEGER NOT NULL,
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
    "metro" TEXT,
    "requireMedBook" BOOLEAN NOT NULL DEFAULT false,
    "requireWorkPermit" BOOLEAN NOT NULL DEFAULT false,
    "autoHire" BOOLEAN NOT NULL DEFAULT false,
    "autoHireWindowMin" INTEGER NOT NULL DEFAULT 180,
    "autoHireDecideAt" DATETIME,
    "autoHireDoneAt" DATETIME,
    CONSTRAINT "Shift_hrId_fkey" FOREIGN KEY ("hrId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Shift_positionId_fkey" FOREIGN KEY ("positionId") REFERENCES "Position" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Shift" ("address", "autoHire", "autoHireDecideAt", "autoHireDoneAt", "autoHireWindowMin", "city", "createdAt", "description", "headcount", "hiredCount", "hrId", "id", "metro", "payment", "paymentNote", "positionId", "requireMedBook", "requireWorkPermit", "shiftEnd", "shiftStart", "status", "title") SELECT "address", "autoHire", "autoHireDecideAt", "autoHireDoneAt", "autoHireWindowMin", "city", "createdAt", "description", "headcount", "hiredCount", "hrId", "id", "metro", "payment", "paymentNote", "positionId", "requireMedBook", "requireWorkPermit", "shiftEnd", "shiftStart", "status", "title" FROM "Shift";
DROP TABLE "Shift";
ALTER TABLE "new_Shift" RENAME TO "Shift";
CREATE INDEX "Shift_shiftStart_idx" ON "Shift"("shiftStart");
CREATE INDEX "Shift_status_shiftStart_idx" ON "Shift"("status", "shiftStart");
CREATE INDEX "Shift_autoHire_autoHireDoneAt_autoHireDecideAt_idx" ON "Shift"("autoHire", "autoHireDoneAt", "autoHireDecideAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
