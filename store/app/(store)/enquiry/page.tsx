import type { Metadata } from "next";
import { getDb } from "@/db/client";
import { getSetting } from "@/server/settings/service";
import { QuoteForm } from "@/store/quote-form";

export const metadata: Metadata = {
  title: "Enquiry",
  description: "Tell us about your wedding cake, celebration or event and we will send you a quote.",
};

export default async function EnquiryPage({
  searchParams,
}: {
  searchParams: Promise<{ occasion?: string }>;
}) {
  const [{ occasion }, terms] = await Promise.all([searchParams, getSetting(getDb(), "quotes.terms")]);
  return (
    <div className="store-wrap max-w-2xl py-12 sm:py-16">
      <div className="mb-10 text-center">
        <h1 className="heading-page">Tell us about your celebration</h1>
        <p className="mt-4 text-[15px] leading-loose">
          Wedding cakes, custom designs and large orders. We answer within {terms.responseDays} working days,
          with a quote you can pay online.
        </p>
      </div>
      <QuoteForm occasion={occasion} />
    </div>
  );
}
