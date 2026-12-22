-- AI 사용량: 캐시 토큰 · 종량 API 로 했다면 낼 돈 (구독이라 실제로 낸 돈은 아님)
ALTER TABLE "AiUsage" ADD COLUMN "cacheReadTokens" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AiUsage" ADD COLUMN "cacheWriteTokens" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AiUsage" ADD COLUMN "costUsd" DOUBLE PRECISION;
