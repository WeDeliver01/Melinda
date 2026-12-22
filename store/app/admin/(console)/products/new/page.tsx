import type { Metadata } from "next";
import { ActionForm } from "@/admin/action-form";
import { Field, Input } from "@/ui/form";
import { Card, PageHeader } from "@/ui/surface";
import { createProductAction } from "../actions";

export const metadata: Metadata = { title: "New product" };

export default function NewProduct() {
  return (
    <>
      <PageHeader
        title="New product"
        description="Start with the basics. Sizes, flavours, photos and the rest come next."
      />
      <Card className="max-w-2xl p-6">
        <ActionForm action={createProductAction} submitLabel="Create product">
          <Field label="Title" htmlFor="title">
            <Input id="title" name="title" required maxLength={120} autoFocus />
          </Field>
          <Field label="Price (R)" htmlFor="price">
            <Input
              id="price"
              name="price"
              inputMode="decimal"
              required
              placeholder="350.00"
              className="max-w-40"
            />
          </Field>
        </ActionForm>
      </Card>
    </>
  );
}
