import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/admin/action-form";
import { OptionSetFields } from "@/admin/option-set-fields";
import { getDb } from "@/db/client";
import { getOptionSet } from "@/server/catalog/option-sets";
import { centsToRands } from "@/server/settings/fields";
import { Card, CardHeader, PageHeader } from "@/ui/surface";
import { deleteOptionSetAction, saveOptionSetAction } from "../actions";

export const metadata: Metadata = { title: "Flavours and options" };

export default async function EditOptionSet({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (id !== "new" && !/^[0-9a-f-]{36}$/.test(id)) notFound();
  const set = id === "new" ? null : await getOptionSet(getDb(), id);
  if (id !== "new" && !set) notFound();
  return (
    <>
      <PageHeader
        title={set?.name ?? "New option set"}
        description={
          set
            ? `Used by ${set.products.length} ${set.products.length === 1 ? "product" : "products"}.`
            : undefined
        }
      />
      <div className="space-y-6">
        <Card>
          <div className="px-6 py-6">
            <ActionForm action={saveOptionSetAction.bind(null, id)}>
              <OptionSetFields
                name={set?.name ?? ""}
                label={set?.label ?? ""}
                help={set?.help ?? ""}
                type={set?.type ?? "single"}
                choices={(set?.choices ?? []).map((c) => ({
                  ...c,
                  amount: !c.amount
                    ? ""
                    : c.pricing === "percent"
                      ? String(c.amount)
                      : centsToRands(c.amount),
                }))}
              />
            </ActionForm>
          </div>
        </Card>
        {set?.products.length ? (
          <Card>
            <CardHeader title="Used by" />
            <ul className="flex flex-wrap gap-x-6 gap-y-2 px-6 py-5 text-sm">
              {set.products.map((p) => (
                <li key={p.id}>
                  <Link href={`/admin/products/${p.id}`} className="underline underline-offset-4">
                    {p.title}
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ) : set ? (
          <ActionForm
            action={deleteOptionSetAction.bind(null, set.id)}
            submitLabel="Delete this set"
            variant="danger"
            confirm={`Delete ${set.name}?`}
          />
        ) : null}
      </div>
    </>
  );
}
