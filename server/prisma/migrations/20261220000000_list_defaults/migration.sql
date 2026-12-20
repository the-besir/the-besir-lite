-- 목록 칸 기본값을 빈 목록으로. 비어 있으면 NULL 로 들어가서
-- `drafts isEmpty` 조건(초안 없는 리뷰 찾기)에 안 걸리던 문제를 고친다.

UPDATE "InboxItem" SET "photos" = ARRAY[]::TEXT[] WHERE "photos" IS NULL;
UPDATE "InboxItem" SET "tags" = ARRAY[]::TEXT[] WHERE "tags" IS NULL;
UPDATE "InboxItem" SET "aiTopics" = ARRAY[]::TEXT[] WHERE "aiTopics" IS NULL;
UPDATE "InboxItem" SET "drafts" = ARRAY[]::TEXT[] WHERE "drafts" IS NULL;
UPDATE "Post" SET "hashtags" = ARRAY[]::TEXT[] WHERE "hashtags" IS NULL;
UPDATE "Post" SET "channels" = ARRAY[]::TEXT[] WHERE "channels" IS NULL;

ALTER TABLE "InboxItem" ALTER COLUMN "photos" SET DEFAULT ARRAY[]::TEXT[],
  ALTER COLUMN "tags" SET DEFAULT ARRAY[]::TEXT[],
  ALTER COLUMN "aiTopics" SET DEFAULT ARRAY[]::TEXT[],
  ALTER COLUMN "drafts" SET DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Post" ALTER COLUMN "hashtags" SET DEFAULT ARRAY[]::TEXT[],
  ALTER COLUMN "channels" SET DEFAULT ARRAY[]::TEXT[];
