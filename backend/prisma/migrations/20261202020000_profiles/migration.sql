-- AlterTable
ALTER TABLE "User" ADD COLUMN     "onboardingCompletedAt" TIMESTAMP(3);

-- Existing accounts keep their access; do not force a new welcome on them.
UPDATE "User" SET "onboardingCompletedAt" = CURRENT_TIMESTAMP;
-- Preserve existing paid plans created before creator roles were enforced.
UPDATE "User" SET "role" = 'ORGANIZER'
WHERE "role" = 'PARTICIPANT' AND EXISTS (
  SELECT 1 FROM "Experience" WHERE "Experience"."ownerId" = "User"."id"
  AND "Experience"."price" > 0 AND "Experience"."deletedAt" IS NULL
);
