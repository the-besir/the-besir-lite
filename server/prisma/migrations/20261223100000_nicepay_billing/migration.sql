-- 토스 브랜드페이 → 나이스페이먼츠 정기결제. 브랜드페이로 등록한 결제수단은 쓸 수 없으니 지운다 (운영 전 시험 데이터)
DELETE FROM "BillingMethod" WHERE "provider" = 'toss_brandpay';
ALTER TABLE "BillingMethod" ALTER COLUMN "provider" SET DEFAULT 'nicepay';
