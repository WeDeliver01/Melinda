import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAdmin } from "@/server/auth/admin";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Admin sign in", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function AdminLogin() {
  if (await getAdmin()) redirect("/admin");
  return (
    <main className="flex min-h-dvh items-center justify-center bg-mist px-6">
      <div className="w-full max-w-sm">
        <div className="mb-10 text-center">
          <p className="text-[13px] font-semibold tracking-[0.18em] uppercase">Melinda's Kitchen</p>
          <div className="mx-auto mt-3 h-px w-10 bg-gold" aria-hidden />
        </div>
        <div className="rounded-[var(--radius-xl)] bg-paper p-8 shadow-[var(--shadow-soft)]">
          <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Sign in</h1>
          <p className="mt-1 text-sm text-muted">Store administration</p>
          <LoginForm />
        </div>
      </div>
    </main>
  );
}
