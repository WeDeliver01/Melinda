import type { Metadata } from "next";
import { SECTIONS } from "@/content/sections";
import { ContactBlock, FaqList } from "@/store/sections/render";

export const metadata: Metadata = {
  title: "FAQ",
  description: "Answers about ordering, payment, delivery, allergies and looking after your cake.",
};

export default function FaqPage() {
  return (
    <>
      <FaqList heading="Frequently asked questions" first />
      <ContactBlock s={{ ...SECTIONS.contact.defaults, heading: "Still need help?" }} />
    </>
  );
}
