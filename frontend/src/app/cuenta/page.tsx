import { requirePageUser } from "@/lib/server-auth";
import Profile from "@/components/profile";
export default async function Page() {
  return <Profile user={await requirePageUser("/cuenta")} />;
}
