import { deliverPendingEmails } from "../src/services/email.service.js";
import { prisma } from "../src/db.js";
try {
  console.log(await deliverPendingEmails());
} finally {
  await prisma.$disconnect();
}
