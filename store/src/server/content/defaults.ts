import { ABOUT_PARAGRAPHS, HOME_STATEMENT, HOME_WELCOME, TERMS } from "@/content/original-copy";
import { newSection, type PageSection, type SectionType } from "@/content/sections";

/** Pages the store starts with, in Melinda's own words. After that they are edited in Design. */

const section = (type: SectionType, settings: Record<string, unknown> = {}): PageSection => {
  const s = newSection(type);
  return { ...s, settings: { ...s.settings, ...settings } };
};

const text = (heading: string, body: string) =>
  section("rich_text", { heading, body: body.trim(), width: "narrow" });

export const STARTER_ACTOR = "starter";

/** Finds an uploaded photo by its original file name. Empty when it has not been imported. */
export type PhotoLookup = (file: string) => string;
const noPhotos: PhotoLookup = () => "";

export interface DefaultPage {
  slug: string;
  title: string;
  kind: "home" | "policy" | "landing";
  seoDescription: string;
  sections: (photo?: PhotoLookup) => PageSection[];
}

const shoot = (n: number) => `2020_09_Styled-Shoot-Hello-Timber-16-Aug-2020-${n}`;
const photos = (photo: PhotoLookup, files: string[]) =>
  files.map((f) => ({ imageId: photo(f), caption: "" })).filter((x) => x.imageId);

export const DEFAULT_PAGES: DefaultPage[] = [
  {
    slug: "home",
    title: "Home",
    kind: "home",
    seoDescription:
      "A studio-based bakery in Faerie Glen, Pretoria. Wedding cakes, celebration cakes and baked treats, all made to order.",
    sections: (photo = noPhotos) => [
      section("slider", {
        items: [
          "2020_09_Z1B0058",
          "2020_09_Z1B0006-2",
          "2020_09_Z1B0091",
          "2020_09_Z1B0071",
          "2020_09_Z1B0015",
          "2020_09_Z1B0022",
          "2020_09_Z1B0030",
          "2020_09_Z1B0081",
          "2020_09_Z1B0104",
          "2020_09_Z1B0116",
          "2020_09_SS1-190-1",
          "2020_09_SS2-38",
          shoot(110),
        ]
          .map((f) => ({ imageId: photo(f), href: "" }))
          .filter((x) => x.imageId),
      }),
      section("statement", { text: HOME_STATEMENT }),
      section("split", {
        imageId: photo("2020_09_Z1B0150-2"),
        heading: "Welcome to Melinda's Kitchen",
        body: HOME_WELCOME,
        buttonLabel: "Find out more",
        buttonHref: "/pages/about",
        overlap: true,
      }),
      section("banner", { imageId: photo("BANNER") }),
      section("tiles", {
        items: [
          { imageId: photo("2020_09_Z1B0004-2"), title: "Wedding Cakes", href: "/pages/weddings" },
          { imageId: photo("2020_09_Z1B0110"), title: "Shop", href: "/shop" },
          { imageId: photo("2020_09_Z1B0181"), title: "Contact", href: "/pages/contact" },
        ],
      }),
      section("testimonials"),
    ],
  },
  {
    slug: "about",
    title: "About me",
    kind: "landing",
    seoDescription: "How Melinda's Kitchen came to be, in Melinda's own words.",
    sections: (photo = noPhotos) => [
      section("statement", {
        text: "About me",
        second: "I am Melinda, the proud owner of Melinda’s Kitchen, a bakery located in Pretoria",
      }),
      section("split", {
        imageId: photo("2020_09_Z1B0137"),
        heading: "Hi, my name is Melinda-Michelle Versluis",
        body: ABOUT_PARAGRAPHS.slice(0, 4).join("\n\n"),
        overlap: true,
      }),
      section("split", {
        imageId: photo("2020_09_Z1B0091-1"),
        heading: "",
        body: ABOUT_PARAGRAPHS.slice(4).join("\n\n"),
        imageSide: "right",
      }),
      section("gallery", { items: photos(photo, ["2020_09_Z1B0141"]), columns: 2 }),
    ],
  },
  {
    slug: "weddings",
    title: "Wedding cakes",
    kind: "landing",
    seoDescription:
      "Wedding cakes made to order from scratch, delivered and assembled at your venue around Pretoria.",
    sections: (photo = noPhotos) => [
      section("statement", { text: "Celebrate your beautiful day with a beautiful cake" }),
      section("split", {
        imageId: photo(shoot(64)),
        heading: "Congratulations on your engagement!",
        overlap: true,
        body: `Thank you for considering Melinda's Kitchen to make your wedding cake. We can't wait to create a beautiful cake to complement your special day!

Here are a few things to consider:

- All our wedding cakes are made-to-order from scratch. We don't bake in advance or freeze our cakes. We use high-quality, real ingredients such as 100% dairy butter, Belgian chocolate and fresh eggs. We don't use any artificial flavourants or "baking" chocolate. This means your cake will be tasty and fresh.
- We mainly use white chocolate ganache to cover our cakes. Buttercream and fondant are used to achieve certain designs or on request.
- We prefer to use fresh flowers on our cakes. It is best if your florist can supply the flowers, so that they match the rest of the wedding. We will style the flowers on the cake when delivering the cake to your venue. Alternatively, we can supply flowers at an additional charge.
- All our wedding cakes are delivered by us and most are assembled on-site to avoid damage to the cake while driving on gravel roads.
- Prices are determined by size and design.
- [Cake Sample Boxes](/products/cake-sample-boxes) are available via our online shop.

We have created a few standard wedding cake options, which can easily be ordered via our shop. You can view the collection here: [Standard Wedding Cakes](/collections/wedding-cakes)

Alternatively, please fill out our enquiry form so that we can get started on your custom-designed wedding cake quote.`,
        buttonLabel: "Wedding cake enquiry",
        buttonHref: "/enquiry",
      }),
      section("gallery", {
        items: photos(photo, [
          "2020_09_2020-07-28-09.04.38-1",
          "2020_09_DSC_3870",
          "2020_09_2020-07-28-09.07.26-1",
          "2020_09_IMG-9470",
          "2020_09_SS2-19",
        ]),
        columns: 5,
      }),
    ],
  },
  {
    slug: "gallery",
    title: "Gallery",
    kind: "landing",
    seoDescription: "Wedding cakes, celebration cakes, cupcakes, macarons and cookies from our studio.",
    sections: (photo = noPhotos) => [
      section("statement", {
        text: "Gallery",
        second: "All our products are made-to-order with the finest ingredients and a lot of love",
        tone: "light",
      }),
      section("gallery", {
        items: photos(photo, [
          "2020_09_Z1B0015",
          "2020_09_Z1B0030-1",
          "2020_08_Z1B0044",
          "2020_08_Z1B0052",
          "2020_08_Z1B0076",
          "2020_08_Z1B0095",
          "2020_08_Z1B0170-2",
          "2020_09_Z1B0248",
          "2020_09_Z1B0515",
          "2020_09_Z1B0079",
          "2020_09_2020-07-28-09.04.38-1",
          "2020_09_DSC_3870",
          "2020_09_2020-07-28-09.07.26-1",
          "2020_09_IMG-9470",
          "2020_09_SS2-19",
          shoot(69),
          "2020_09_Edited-181",
          "2020_09_Foto-105-683x1024-1",
          "2020_09_IMG_20200321_104354",
          "2020_09_IMG_20200813_124149",
          "2020_09_IMG_20200816_134524",
          "2020_09_Z1B0071",
          "2020_09_SS1-190",
          shoot(15),
          shoot(46),
        ]),
        columns: 5,
      }),
      section("buttons", { primaryLabel: "General enquiry", primaryHref: "/enquiry" }),
    ],
  },
  {
    slug: "contact",
    title: "Contact me",
    kind: "landing",
    seoDescription: "Call, email or send an enquiry. Consultations are by appointment.",
    sections: (photo = noPhotos) => [
      section("statement", {
        text: "Get in touch",
        second:
          "We are a studio-based bakery with no shopfront. All communication is done via email or phone.",
      }),
      section("split", {
        imageId: photo("2020_09_Z1B0141"),
        heading: "Melinda Versluis",
        imageWidth: "half",
        overlap: true,
        body: `Consultations for wedding cakes, events and other celebrations can be done by appointment.

Cell: [071 676 6777](tel:+27716766777)
Email: [info@melindaskitchen.co.za](mailto:info@melindaskitchen.co.za)

Please complete our enquiry form and we will get back to you as soon as possible.`,
        buttonLabel: "Send an enquiry",
        buttonHref: "/enquiry",
      }),
      section("faq", { heading: "Frequently asked questions" }),
    ],
  },
  {
    // Shown above the products on /shop. It has no page of its own.
    slug: "shop",
    title: "Shop introduction",
    kind: "landing",
    seoDescription: "Celebration cakes, wedding cakes, cupcakes, macarons, cookies and more, made to order.",
    sections: () => [
      section("rich_text", {
        heading: "Shop",
        width: "wide",
        body: `All of our cakes and products can be customised to suit your colour scheme or theme. Use our designs as a base and play around with different icing colours, cake flavours and fillings and cake sizes.

*Click on a product picture to view all the options and add-ons.*

**Please note:** We require 5 days’ lead time, if we aren’t already fully booked. Please WhatsApp or call if you want to order with shorter notice.

**Collection or delivery:** Tuesday to Saturday. Closed on Mondays, Sundays and public holidays. Wedding cake deliveries can be done on closed days per request. Standard collection times are shown on the checkout page.

**Pricing:** Prices are subject to change without prior notice. Prices are valid for 2026. Delivery is charged extra and calculated at checkout from your address.`,
      }),
    ],
  },
  {
    slug: "delivery",
    title: "Collection and delivery",
    kind: "policy",
    seoDescription: "When you can collect or have your order delivered, and how delivery is charged.",
    sections: () => [
      text(
        "Collection and delivery",
        `
We bake everything to order, so you choose a date and time at checkout. Collection and delivery run from Tuesday to Saturday. We are closed on Sundays, Mondays and public holidays. The times open on each day are shown when you pick your date.

## Collection
Collect from our studio in Faerie Glen, Pretoria. We are a studio-based bakery with no shopfront, so the full address is sent to you with your confirmation once your order is paid.

## Delivery
Delivery is charged extra. Enter your address at checkout and the cost is shown before you pay. If your address is outside our usual delivery area, you can still order: we will check the trip and send you the delivery cost separately.

## Wedding cakes
All our wedding cakes are delivered by us, and most are assembled on-site. Wedding cake deliveries can be done on closed days by request.

## Transporting your cake
Transport the cake on a flat surface, such as the floor of the passenger seat (not the car seat), and turn on your air-conditioning. Once your products have been collected, we cannot be held responsible for any damage. See our [terms and conditions](/pages/terms).
`,
      ),
    ],
  },
  {
    slug: "terms",
    title: "Terms and conditions",
    kind: "policy",
    seoDescription: "The terms that apply when you order from Melinda's Kitchen.",
    sections: () => [text("Terms and conditions", TERMS)],
  },
  {
    slug: "privacy",
    title: "Privacy policy",
    kind: "policy",
    seoDescription: "What personal information we collect, why, and your rights.",
    sections: () => [
      text(
        "Privacy policy",
        `
The collection, use and disclosure of your information when you use www.melindaskitchen.co.za is only for the purpose of fulfilling your order, to communicate with you and to share marketing. Data collected via our website and third-party platforms will not be shared or sold.

## What we collect
- Your name, email address, phone number and address when you order or send an enquiry.
- Any photos you send us with an order or enquiry, so that we can match your design.
- Your order history, saved addresses and favourites if you create an account.
- Anonymous visit counts, using a short-lived cookie that holds no personal information.

## Who helps us process it
Only the companies needed to complete your order: our payment providers, the map service that measures the delivery distance, our email provider, and our reporting provider (Operandis), which receives order details so that we can see how the shop is doing.

## Your rights
You may ask what information we hold about you, ask us to correct it, or ask us to delete it. If you have an account, you can download your data and delete your account yourself. You may also complain to the Information Regulator.

## Questions
You can contact us via email: [info@melindaskitchen.co.za](mailto:info@melindaskitchen.co.za)
`,
      ),
    ],
  },
];

export const POLICY_SLUGS = DEFAULT_PAGES.filter((p) => p.kind === "policy").map((p) => p.slug);
