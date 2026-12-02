-- AlterTable
ALTER TABLE "Experience" ADD COLUMN     "deletedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "EventReport" (
    "id" UUID NOT NULL,
    "experienceId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "reason" VARCHAR(40) NOT NULL,
    "details" VARCHAR(1000) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'OPEN',
    "resolution" VARCHAR(500),
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CheckoutAttempt" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "occurrenceId" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "sessionId" TEXT,
    "paymentIntentId" TEXT,
    "reservationId" UUID,
    "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CheckoutAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EventReport_status_createdAt_idx" ON "EventReport"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "EventReport_experienceId_userId_key" ON "EventReport"("experienceId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "CheckoutAttempt_sessionId_key" ON "CheckoutAttempt"("sessionId");

-- CreateIndex
CREATE INDEX "CheckoutAttempt_occurrenceId_status_expiresAt_idx" ON "CheckoutAttempt"("occurrenceId", "status", "expiresAt");

-- CreateIndex
CREATE INDEX "CheckoutAttempt_userId_occurrenceId_idx" ON "CheckoutAttempt"("userId", "occurrenceId");

-- AddForeignKey
ALTER TABLE "EventReport" ADD CONSTRAINT "EventReport_experienceId_fkey" FOREIGN KEY ("experienceId") REFERENCES "Experience"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventReport" ADD CONSTRAINT "EventReport_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutAttempt" ADD CONSTRAINT "CheckoutAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutAttempt" ADD CONSTRAINT "CheckoutAttempt_occurrenceId_fkey" FOREIGN KEY ("occurrenceId") REFERENCES "Occurrence"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

