-- 배달앱 매출 (배민 · 요기요 · 배달특급): 주문 한 건씩 + 일별 합계, 연결마다 3년치 채우기 상태

ALTER TABLE "Connection" ADD COLUMN "salesState" JSONB;

-- CreateTable
CREATE TABLE "SalesOrder" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "shopId" TEXT,
    "orderedAt" TIMESTAMP(3) NOT NULL,
    "date" DATE NOT NULL,
    "status" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "payMethod" TEXT,
    "menuAmount" INTEGER,
    "discount" INTEGER,
    "deliveryTip" INTEGER,
    "payAmount" INTEGER NOT NULL,
    "fee" INTEGER,
    "deliveryCost" INTEGER,
    "settleAmount" INTEGER,
    "settleDate" DATE,
    "items" JSONB NOT NULL,
    "detail" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalesOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesDaily" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "orders" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "delivery" INTEGER NOT NULL,
    "takeout" INTEGER NOT NULL,
    "eatin" INTEGER NOT NULL,
    "cancelled" INTEGER NOT NULL,
    "cancelledAmount" INTEGER NOT NULL,
    "fee" INTEGER NOT NULL,
    "deliveryCost" INTEGER NOT NULL,
    "settle" INTEGER NOT NULL,
    "unsettled" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalesDaily_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SalesOrder_storeId_channel_externalId_key" ON "SalesOrder"("storeId", "channel", "externalId");
CREATE INDEX "SalesOrder_storeId_date_idx" ON "SalesOrder"("storeId", "date");
CREATE UNIQUE INDEX "SalesDaily_storeId_channel_date_key" ON "SalesDaily"("storeId", "channel", "date");

-- AddForeignKey
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalesDaily" ADD CONSTRAINT "SalesDaily_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
