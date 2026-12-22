"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, runAdmin, str } from "@/admin/action";
import { deleteOptionSet, type OptionSetInput, saveOptionSet } from "@/server/catalog/option-sets";
import { UserError } from "@/server/errors";
import { randsToCents } from "@/server/settings/fields";

interface ChoiceRow {
  id?: string;
  label?: string;
  pricing?: string;
  amount?: string;
  active?: boolean;
}

/** `id` is "new" for a new set. The choices arrive as one JSON field, amounts as typed. */
export async function saveOptionSetAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await runAdmin(async ({ tx, actor }) => {
    const rows = JSON.parse(str(form, "choices") || "[]") as ChoiceRow[];
    const choices = rows
      .filter((c) => c.label?.trim())
      .map((c) => {
        const typed = String(c.amount ?? "").trim();
        const amount = !typed ? 0 : c.pricing === "percent" ? Number(typed) : randsToCents(typed);
        if (!Number.isInteger(amount))
          throw new UserError(`${c.label}: amounts look like 350 or 349.99. Percentages are whole numbers.`);
        return {
          id: c.id ?? "",
          label: c.label!,
          pricing: c.pricing as "once" | "each" | "percent",
          amount,
          active: c.active !== false,
        };
      });
    const savedId = await saveOptionSet(tx, actor, id === "new" ? null : id, {
      name: str(form, "name"),
      label: str(form, "label"),
      help: str(form, "help"),
      type: str(form, "type") as OptionSetInput["type"],
      choices,
    });
    return {
      ok: true,
      message: "Saved.",
      ...(id === "new" ? { redirect: `/admin/options/${savedId}` } : {}),
    };
  });
  revalidatePath("/", "layout");
  return r;
}

export async function deleteOptionSetAction(id: string, _: ActionState): Promise<ActionState> {
  return runAdmin(async ({ tx, actor }) => {
    await deleteOptionSet(tx, actor, id);
    return { ok: true, message: "Deleted.", redirect: "/admin/options" };
  });
}
