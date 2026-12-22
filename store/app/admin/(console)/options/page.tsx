import type { Metadata } from "next";
import Link from "next/link";
import { OPTION_SET_TYPE_LABELS } from "@/admin/labels";
import { getDb } from "@/db/client";
import { listOptionSets } from "@/server/catalog/option-sets";
import { buttonClass } from "@/ui/button";
import { Card, EmptyState, PageHeader } from "@/ui/surface";
import { DataTable, Td } from "@/ui/table";

export const metadata: Metadata = { title: "Flavours and options" };

export default async function OptionSetsPage() {
  const sets = await listOptionSets(getDb());
  return (
    <>
      <PageHeader
        title="Flavours and options"
        description="Everything a customer can choose besides the size. A set is shared: add a flavour here once and it shows on every product that uses the set."
        action={
          <Link href="/admin/options/new" className={buttonClass("primary")}>
            New set
          </Link>
        }
      />
      <Card>
        {sets.length ? (
          <DataTable head={["Set", "Customer sees", "Kind", "Choices", "Used by"]}>
            {sets.map((s) => (
              <tr key={s.id}>
                <Td>
                  <Link href={`/admin/options/${s.id}`} className="font-medium hover:underline">
                    {s.name}
                  </Link>
                </Td>
                <Td>{s.label}</Td>
                <Td>{OPTION_SET_TYPE_LABELS[s.type]}</Td>
                <Td className="max-w-md text-muted">
                  {s.choices
                    .filter((c) => c.active)
                    .slice(0, 4)
                    .map((c) => c.label)
                    .join(", ")}
                  {s.choices.length > 4 ? ` and ${s.choices.length - 4} more` : ""}
                </Td>
                <Td className="whitespace-nowrap">
                  {s.products} {s.products === 1 ? "product" : "products"}
                </Td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <EmptyState title="No option sets yet">Start with your cake flavours.</EmptyState>
        )}
      </Card>
    </>
  );
}
