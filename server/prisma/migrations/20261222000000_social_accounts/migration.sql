-- 로그인 수단을 User 칸(kakaoId · naverId · appleId · googleId)에서 Account 표(1:N)로 옮긴다.
-- 카카오 · 네이버가 준 연락처가 같으면 같은 사람으로 묶기 위해 phoneVerified 를 둔다.

-- CreateTable
CREATE TABLE "Account" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Account_userId_idx" ON "Account"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Account_provider_providerId_key" ON "Account"("provider", "providerId");

-- AddForeignKey
ALTER TABLE "Account" ADD CONSTRAINT "Account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 기존 로그인 id 옮기기
INSERT INTO "Account" ("id", "userId", "provider", "providerId", "email", "createdAt")
SELECT gen_random_uuid()::text, "id", 'kakao', "kakaoId", "email", "createdAt" FROM "User" WHERE "kakaoId" IS NOT NULL;
INSERT INTO "Account" ("id", "userId", "provider", "providerId", "email", "createdAt")
SELECT gen_random_uuid()::text, "id", 'naver', "naverId", "email", "createdAt" FROM "User" WHERE "naverId" IS NOT NULL;
INSERT INTO "Account" ("id", "userId", "provider", "providerId", "email", "createdAt")
SELECT gen_random_uuid()::text, "id", 'apple', "appleId", "email", "createdAt" FROM "User" WHERE "appleId" IS NOT NULL;
INSERT INTO "Account" ("id", "userId", "provider", "providerId", "email", "createdAt")
SELECT gen_random_uuid()::text, "id", 'google', "googleId", "email", "createdAt" FROM "User" WHERE "googleId" IS NOT NULL;

-- DropIndex
DROP INDEX "User_appleId_key";

-- DropIndex
DROP INDEX "User_googleId_key";

-- DropIndex
DROP INDEX "User_kakaoId_key";

-- DropIndex
DROP INDEX "User_naverId_key";

-- AlterTable: 지금 있는 연락처는 직접 입력했을 수도 있어 확인 안 된 것으로 둔다 (다음 네이버 · 카카오 로그인 때 같은 번호면 확인됨)
ALTER TABLE "User" DROP COLUMN "appleId",
DROP COLUMN "googleId",
DROP COLUMN "kakaoId",
DROP COLUMN "naverId",
ADD COLUMN     "phoneVerified" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "User_phone_idx" ON "User"("phone");
