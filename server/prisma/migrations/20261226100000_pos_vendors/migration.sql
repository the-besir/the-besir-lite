-- POS 매출 연결: 사장님이 넣은 POS 종류 · 접속 사이트, 처음 보는 POS 는 수집기가 연동 코드를 만드는 동안 pending

ALTER TYPE "ConnStatus" ADD VALUE IF NOT EXISTS 'pending';

ALTER TABLE "Connection" ADD COLUMN "posVendor" TEXT,
ADD COLUMN "siteUrl" TEXT;

-- CreateTable
CREATE TABLE "PosVendor" (
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hosts" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "loginUrl" TEXT,
    "status" TEXT NOT NULL DEFAULT 'requested',
    "note" TEXT,
    "buildJobId" TEXT,
    "commit" TEXT,
    "builtAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PosVendor_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "PosVendor_status_idx" ON "PosVendor"("status");
