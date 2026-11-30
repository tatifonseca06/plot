import { requirePageUser } from "@/lib/server-auth";
import View from "@/components/community/reservations";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ session_id?: string }>;
}) {
  await requirePageUser("/reservas");
  const { session_id } = await searchParams;
  return <View sessionId={session_id} />;
}
