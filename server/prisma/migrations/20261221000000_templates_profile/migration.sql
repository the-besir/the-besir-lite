-- 가입 필수 정보
ALTER TABLE "User" ADD COLUMN "gender" TEXT;
ALTER TABLE "User" ADD COLUMN "ageRange" TEXT;

-- 게시글 템플릿 입히기
ALTER TABLE "Post" ADD COLUMN "templateId" TEXT;
ALTER TABLE "Post" ADD COLUMN "templateTexts" JSONB;
ALTER TABLE "PostMedia" ADD COLUMN "sourceUrl" TEXT;
ALTER TABLE "PostMedia" ADD COLUMN "overlayUrl" TEXT;
ALTER TABLE "PostMedia" ADD COLUMN "ratio" TEXT;
ALTER TABLE "PostMedia" ADD COLUMN "renderStatus" TEXT NOT NULL DEFAULT 'done';
ALTER TABLE "PostMedia" ADD COLUMN "renderError" TEXT;

-- 말투 템플릿
CREATE TABLE "ToneTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "guide" TEXT NOT NULL,
    "samples" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "emoji" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ToneTemplate_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ToneTemplate_active_order_idx" ON "ToneTemplate"("active", "order");

-- 게시글 템플릿
CREATE TABLE "PostTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "ratio" TEXT NOT NULL DEFAULT '1:1',
    "frameUrl" TEXT,
    "slots" JSONB NOT NULL DEFAULT '[]',
    "kinds" TEXT[] DEFAULT ARRAY['image', 'video']::TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PostTemplate_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PostTemplate_active_order_idx" ON "PostTemplate"("active", "order");

-- 기본 말투 템플릿 4개 (운영자 화면에서 고치거나 끌 수 있다)
INSERT INTO "ToneTemplate" ("id", "name", "description", "guide", "samples", "emoji", "order", "updatedAt") VALUES
('0193f000-0000-7000-8000-000000000001', '다정한 사장님', '따뜻하고 친근하게', '단골에게 말하듯 따뜻하고 친근하게 쓴다. 손님이 말한 메뉴나 상황을 하나 짚어 고마움을 전하고, 다시 오시라는 말로 마무리한다. 2~4문장.', ARRAY['맛있게 드셔 주셔서 정말 감사해요! 다음에 오시면 더 정성껏 준비할게요 :)'], true, 1, CURRENT_TIMESTAMP),
('0193f000-0000-7000-8000-000000000002', '정중한 사장님', '깔끔하고 예의 바르게', '존댓말로 정중하고 깔끔하게 쓴다. 과한 감탄사와 이모티콘은 쓰지 않는다. 감사 인사, 손님 말에 대한 답, 재방문 부탁 순서로 2~3문장.', ARRAY['소중한 리뷰 남겨 주셔서 감사합니다. 말씀해 주신 부분 잘 새기겠습니다. 다음 방문도 기다리겠습니다.'], false, 2, CURRENT_TIMESTAMP),
('0193f000-0000-7000-8000-000000000003', '밝은 사장님', '활기차고 유쾌하게', '밝고 활기차게, 짧은 문장으로 쓴다. 느낌표와 이모티콘을 적당히 쓴다. 2~3문장.', ARRAY['와 이렇게 좋은 리뷰라니요! 덕분에 오늘 하루 힘이 나요 😊 또 놀러 오세요!'], true, 3, CURRENT_TIMESTAMP),
('0193f000-0000-7000-8000-000000000004', '차분한 사장님', '담백하고 차분하게', '담백하고 차분하게, 꾸밈 없이 쓴다. 이모티콘은 쓰지 않는다. 1~3문장.', ARRAY['방문해 주셔서 감사합니다. 늘 같은 맛으로 준비하겠습니다.'], false, 4, CURRENT_TIMESTAMP);
