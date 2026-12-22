-- 요금제를 '프로 플러스' 하나로 (2026-12-22). 무료 · 베이직 · 프로가 없어진다.
-- 결제해서 쓰던 베이직 · 프로는 프로 플러스로 옮기고, 무료는 '결제 전'(plan free) 그대로 둔다.
UPDATE "Subscription" SET "plan" = 'plus' WHERE "plan" IN ('basic', 'pro');
UPDATE "Subscription" SET "pendingPlan" = NULL WHERE "pendingPlan" IN ('free', 'basic', 'pro', 'plus');
