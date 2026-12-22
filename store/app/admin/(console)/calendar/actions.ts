"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, runAdmin, str } from "@/admin/action";
import { blockDates, unblockDates } from "@/server/fulfilment/schedule";

export async function blockDatesAction(_: ActionState, form: FormData): Promise<ActionState> {
  const r = await runAdmin(async ({ tx, actor }) => {
    const from = str(form, "from");
    const n = await blockDates(tx, actor, from, str(form, "to") || from, str(form, "reason"));
    return `${n} ${n === 1 ? "day" : "days"} blocked.`;
  });
  revalidatePath("/admin/calendar");
  return r;
}

export async function unblockDateAction(day: string, _: ActionState): Promise<ActionState> {
  const r = await runAdmin(async ({ tx, actor }) => {
    await unblockDates(tx, actor, [day]);
    return "Open again.";
  });
  revalidatePath("/admin/calendar");
  return r;
}
