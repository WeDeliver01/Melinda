import type { Metadata } from "next";
import { safeNext } from "@/server/customers/session";
import { LinkSignIn } from "@/store/account/link-sign-in";

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false },
  // The address holds the one-time link, so it is never sent on to another site.
  referrer: "no-referrer",
};

type Props = { params: Promise<{ token: string }>; searchParams: Promise<{ next?: string }> };

export default async function LinkPage({ params, searchParams }: Props) {
  const [{ token }, sp] = await Promise.all([params, searchParams]);
  return (
    <div className="mx-auto max-w-md px-5 pt-16 pb-8 text-center sm:px-8">
      <h1 className="heading-page">Sign in</h1>
      <p className="mt-4">Press the button to finish signing in on this device.</p>
      <LinkSignIn token={token} next={safeNext(sp.next)} />
    </div>
  );
}
