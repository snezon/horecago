-- AlterTable
ALTER TABLE "Org" ADD COLUMN "lat" REAL;
ALTER TABLE "Org" ADD COLUMN "lng" REAL;

-- AlterTable
ALTER TABLE "WorkerProfile" ADD COLUMN "homeAddress" TEXT;
ALTER TABLE "WorkerProfile" ADD COLUMN "homeLat" REAL;
ALTER TABLE "WorkerProfile" ADD COLUMN "homeLng" REAL;

-- AlterTable
ALTER TABLE "Shift" ADD COLUMN "lat" REAL;
ALTER TABLE "Shift" ADD COLUMN "lng" REAL;
