import { redirect } from "next/navigation";
import { requirePageUser } from "@/lib/server-auth";
import { safeReturnTo } from "@/lib/return-to";
import Profile from "@/components/profile";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const user = await requirePageUser("/bienvenida", false, true);
  const { next } = await searchParams;
  const destination =
    next === "/bienvenida" ? "/experiencias" : safeReturnTo(next);
  if (user.role === "ADMIN" || user.onboardingCompletedAt)
    redirect(destination);
  return <Profile user={user} onboarding returnTo={destination} />;
}
