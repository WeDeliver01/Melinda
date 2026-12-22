import { signOut } from "@/server/auth/session";

export async function POST() {
  await signOut();
  // Relative, because behind the proxy the app does not see its public address.
  return new Response(null, { status: 303, headers: { location: "/admin/login" } });
}
