-- AlterTable
ALTER TABLE "HRProfile" ADD COLUMN "cityKey" TEXT;

-- AlterTable
ALTER TABLE "Org" ADD COLUMN "city" TEXT;
ALTER TABLE "Org" ADD COLUMN "cityKey" TEXT;

-- AlterTable
ALTER TABLE "Shift" ADD COLUMN "cityKey" TEXT;

-- CreateIndex
CREATE INDEX "Shift_cityKey_idx" ON "Shift"("cityKey");
