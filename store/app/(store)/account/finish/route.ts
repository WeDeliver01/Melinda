import { redirect } from "next/navigation";
import { finishSignIn, getSignedInUser, safeNext } from "@/server/customers/session";

/** Links the customer record of someone who is signed in without one, then returns to `next`. */
export async function GET(request: Request) {
  const next = safeNext(new URL(request.url).searchParams.get("next"));
  const user = await getSignedInUser();
  if (!user) redirect(`/account/login?next=${encodeURIComponent(next)}`);
  await finishSignIn(user);
  redirect(next);
}
