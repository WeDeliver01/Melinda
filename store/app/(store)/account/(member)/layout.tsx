import type { ReactNode } from "react";
import { requireCustomer } from "@/server/customers/session";
import { AccountNav } from "@/store/account/account-nav";
import { signOutAction } from "@/store/account-actions";

export const dynamic = "force-dynamic";

export default async function AccountLayout({ children }: { children: ReactNode }) {
  const c = await requireCustomer();
  return (
    <div className="store-wrap pt-12">
      <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[14px] text-muted">{c.email}</p>
          <h1 className="heading-page mt-1">{c.firstName ? `Hi ${c.firstName}` : "Your account"}</h1>
        </div>
        <form action={signOutAction}>
          <button type="submit" className="text-[14px] text-ink-soft underline hover:text-ink">
            Sign out
          </button>
        </form>
      </div>
      <AccountNav />
      <div className="mt-10">{children}</div>
    </div>
  );
}
