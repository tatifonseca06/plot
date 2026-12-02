import { requirePageUser } from "@/lib/server-auth";
import Users from "@/components/admin-users";
export default async function Page() {
  await requirePageUser("/admin/usuarios", true);
  return <Users />;
}
