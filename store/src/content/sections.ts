import { z } from "zod";

/**
 * The section library. Each section has a schema, defaults and the fields its settings form shows.
 * Shared by the admin builder (client) and the storefront renderer (server), so it holds no
 * database or server code.
 */

const href = z
  .string()
  .trim()
  .max(500)
  .refine(
    (v) => v === "" || /^(\/|https:\/\/|mailto:|tel:|#)/.test(v),
    "Start with /, https://, mailto: or tel:",
  );
const text = (max: number) => z.string().trim().max(max);
const media = z.union([z.uuid(), z.literal("")]);
const tone = z.enum(["light", "mist"]);

export const TRUST_ICONS = ["truck", "lock", "gift", "heart", "calendar", "cake", "star", "message"] as const;

export type Field =
  | { key: string; label: string; type: "text" | "url"; help?: string; max?: number; placeholder?: string }
  | { key: string; label: string; type: "textarea" | "richtext"; help?: string; rows?: number; max?: number }
  | { key: string; label: string; type: "image"; help?: string }
  | {
      key: string;
      label: string;
      type: "select";
      options: readonly { value: string; label: string }[];
      help?: string;
    }
  | { key: string; label: string; type: "boolean"; help?: string }
  | { key: string; label: string; type: "number"; min: number; max: number; help?: string }
  | { key: string; label: string; type: "collection"; help?: string; allowEmpty?: boolean }
  | {
      key: string;
      label: string;
      type: "list";
      fields: Field[];
      max: number;
      itemLabel: string;
      help?: string;
    };

const opts = <T extends string>(pairs: [T, string][]) => pairs.map(([value, label]) => ({ value, label }));
const TONES = opts([
  ["light", "White"],
  ["mist", "Sage"],
]);

interface Def<S extends z.ZodType> {
  label: string;
  description: string;
  schema: S;
  defaults: z.infer<S>;
  fields: Field[];
}
const def = <S extends z.ZodType>(d: Def<S>) => d;

export const SECTIONS = {
  slider: def({
    label: "Photo slider",
    description: "A row of photos that moves along by itself. Portrait photos work best.",
    schema: z.object({
      items: z.array(z.object({ imageId: media, href })).max(20),
      seconds: z.number().int().min(0).max(20),
    }),
    defaults: { items: [], seconds: 5 },
    fields: [
      {
        key: "items",
        label: "Photos",
        type: "list",
        max: 20,
        itemLabel: "photo",
        fields: [
          { key: "imageId", label: "Photo", type: "image" },
          { key: "href", label: "Link (optional)", type: "url" },
        ],
      },
      {
        key: "seconds",
        label: "Seconds between moves",
        type: "number",
        min: 0,
        max: 20,
        help: "0 keeps it still. It never moves for visitors who ask their device for less motion.",
      },
    ],
  }),
  statement: def({
    label: "Statement",
    description: "One or two sentences in gold italics on a sage band.",
    schema: z.object({ text: text(600).min(1, "Required"), second: text(300), tone }),
    defaults: {
      text: "All our products are made-to-order with the finest ingredients and a lot of love.",
      second: "",
      tone: "mist",
    },
    fields: [
      { key: "text", label: "Text", type: "textarea", rows: 3, max: 600 },
      { key: "second", label: "Second line, in capitals (optional)", type: "text", max: 300 },
      { key: "tone", label: "Background", type: "select", options: TONES },
    ],
  }),
  banner: def({
    label: "Photo banner",
    description: "A wide photo with a white plate over it for a heading, a line and a button.",
    schema: z.object({
      imageId: media,
      heading: text(120).min(1, "Required"),
      quote: text(200),
      buttonLabel: text(40),
      buttonHref: href,
    }),
    defaults: {
      imageId: "",
      heading: "The Experience",
      quote: "When wedding cake artistry collides with the world of luxury.",
      buttonLabel: "",
      buttonHref: "",
    },
    fields: [
      { key: "imageId", label: "Photo", type: "image", help: "Wide photos work best." },
      { key: "heading", label: "Heading", type: "text", max: 120 },
      { key: "quote", label: "Line below, in capitals", type: "text", max: 200 },
      { key: "buttonLabel", label: "Button", type: "text", max: 40 },
      { key: "buttonHref", label: "Button link", type: "url" },
    ],
  }),
  tiles: def({
    label: "Photo links",
    description: "Photos in a row, each with a title and a link.",
    schema: z.object({
      items: z.array(z.object({ imageId: media, title: text(60).min(1, "Required"), href })).max(6),
    }),
    defaults: { items: [] },
    fields: [
      {
        key: "items",
        label: "Links",
        type: "list",
        max: 6,
        itemLabel: "link",
        fields: [
          { key: "imageId", label: "Photo", type: "image" },
          { key: "title", label: "Title", type: "text", max: 60 },
          { key: "href", label: "Link", type: "url" },
        ],
      },
    ],
  }),
  gallery: def({
    label: "Photo gallery",
    description: "A grid of photos. Visitors can open each one larger.",
    schema: z.object({
      heading: text(120),
      items: z.array(z.object({ imageId: media, caption: text(120) })).max(60),
      columns: z.number().int().min(2).max(5),
    }),
    defaults: { heading: "", items: [], columns: 5 },
    fields: [
      { key: "heading", label: "Heading", type: "text", max: 120 },
      {
        key: "items",
        label: "Photos",
        type: "list",
        max: 60,
        itemLabel: "photo",
        fields: [
          { key: "imageId", label: "Photo", type: "image" },
          { key: "caption", label: "Caption (optional)", type: "text", max: 120 },
        ],
      },
      { key: "columns", label: "Photos per row on a computer", type: "number", min: 2, max: 5 },
    ],
  }),
  buttons: def({
    label: "Buttons",
    description: "A centred line of text with one or two buttons.",
    schema: z.object({
      text: text(400),
      primaryLabel: text(40),
      primaryHref: href,
      secondaryLabel: text(40),
      secondaryHref: href,
    }),
    defaults: {
      text: "",
      primaryLabel: "Send an enquiry",
      primaryHref: "/enquiry",
      secondaryLabel: "",
      secondaryHref: "",
    },
    fields: [
      { key: "text", label: "Text", type: "textarea", rows: 2, max: 400 },
      { key: "primaryLabel", label: "Main button", type: "text", max: 40 },
      { key: "primaryHref", label: "Main button link", type: "url", placeholder: "/enquiry" },
      { key: "secondaryLabel", label: "Second button", type: "text", max: 40 },
      { key: "secondaryHref", label: "Second button link", type: "url" },
    ],
  }),
  product_grid: def({
    label: "Products",
    description: "A grid or scrolling row of products: featured, newest, or from a collection.",
    schema: z.object({
      heading: text(80),
      source: z.enum(["featured", "newest", "collection"]),
      collectionId: media,
      limit: z.number().int().min(2).max(12),
      layout: z.enum(["grid", "row"]),
      viewAllHref: href,
    }),
    defaults: {
      heading: "Featured",
      source: "featured",
      collectionId: "",
      limit: 8,
      layout: "grid",
      viewAllHref: "/shop",
    },
    fields: [
      { key: "heading", label: "Heading", type: "text", max: 80 },
      {
        key: "source",
        label: "Show",
        type: "select",
        options: opts([
          ["featured", "Featured products"],
          ["newest", "Newest products"],
          ["collection", "A collection"],
        ]),
      },
      {
        key: "collectionId",
        label: "Collection",
        type: "collection",
        help: "Used when Show is A collection.",
      },
      { key: "limit", label: "How many", type: "number", min: 2, max: 12 },
      {
        key: "layout",
        label: "Layout",
        type: "select",
        options: opts([
          ["grid", "Grid"],
          ["row", "Scrolling row"],
        ]),
      },
      { key: "viewAllHref", label: "View all link", type: "url" },
    ],
  }),
  collection_grid: def({
    label: "Collections",
    description: "Tiles linking to your collections, with their banner images.",
    schema: z.object({ heading: text(80), limit: z.number().int().min(1).max(9) }),
    defaults: { heading: "Collections", limit: 6 },
    fields: [
      { key: "heading", label: "Heading", type: "text", max: 80 },
      { key: "limit", label: "How many", type: "number", min: 1, max: 9 },
    ],
  }),
  split: def({
    label: "Image and text",
    description: "A photo beside a heading, text and a button.",
    schema: z.object({
      imageId: media,
      heading: text(120),
      body: text(6_000),
      buttonLabel: text(40),
      buttonHref: href,
      imageSide: z.enum(["left", "right"]),
      imageWidth: z.enum(["third", "half"]),
      overlap: z.boolean(),
      tone,
    }),
    defaults: {
      imageId: "",
      heading: "Our story",
      body: "Tell your story here.",
      buttonLabel: "",
      buttonHref: "",
      imageSide: "left",
      imageWidth: "third",
      overlap: false,
      tone: "light",
    },
    fields: [
      { key: "imageId", label: "Photo", type: "image" },
      { key: "heading", label: "Heading", type: "text", max: 120 },
      { key: "body", label: "Text", type: "richtext", rows: 8, max: 6_000 },
      { key: "buttonLabel", label: "Button", type: "text", max: 40 },
      { key: "buttonHref", label: "Button link", type: "url" },
      {
        key: "imageSide",
        label: "Photo side",
        type: "select",
        options: opts([
          ["left", "Left"],
          ["right", "Right"],
        ]),
      },
      {
        key: "imageWidth",
        label: "Photo width",
        type: "select",
        options: opts([
          ["third", "A third"],
          ["half", "Half"],
        ]),
      },
      { key: "overlap", label: "Let the photo overlap the section above", type: "boolean" },
      { key: "tone", label: "Background", type: "select", options: TONES },
    ],
  }),
  testimonials: def({
    label: "Testimonials",
    description: "Customer words: your latest published 4 and 5 star reviews, or ones you type in.",
    schema: z.object({
      heading: text(80),
      source: z.enum(["reviews", "manual"]),
      limit: z.number().int().min(1).max(6),
      items: z
        .array(z.object({ quote: text(400).min(1, "Required"), name: text(60), detail: text(80) }))
        .max(6),
    }),
    defaults: { heading: "Kind words", source: "reviews", limit: 3, items: [] },
    fields: [
      { key: "heading", label: "Heading", type: "text", max: 80 },
      {
        key: "source",
        label: "Show",
        type: "select",
        options: opts([
          ["reviews", "Latest reviews (4 and 5 stars)"],
          ["manual", "The quotes below"],
        ]),
      },
      { key: "limit", label: "How many reviews", type: "number", min: 1, max: 6 },
      {
        key: "items",
        label: "Quotes",
        type: "list",
        max: 6,
        itemLabel: "quote",
        fields: [
          { key: "quote", label: "Quote", type: "textarea", rows: 3, max: 400 },
          { key: "name", label: "Name", type: "text", max: 60 },
          { key: "detail", label: "Detail", type: "text", max: 80, placeholder: "Pretoria" },
        ],
      },
    ],
  }),
  trust_bar: def({
    label: "Trust bar",
    description:
      "Short reassurances (made to order, delivery, secure payment) shown along the top of the footer on every page. Set them on the home page.",
    schema: z.object({
      items: z
        .array(z.object({ icon: z.enum(TRUST_ICONS), title: text(40).min(1, "Required"), text: text(120) }))
        .min(1)
        .max(4),
      tone,
    }),
    defaults: {
      items: [
        { icon: "cake", title: "Made to order", text: "Baked from scratch for your date." },
        { icon: "truck", title: "Collect or delivery", text: "Tuesday to Saturday, by arrangement." },
        { icon: "lock", title: "Secure payment", text: "Pay by card or EFT." },
      ],
      tone: "mist",
    },
    fields: [
      {
        key: "items",
        label: "Points",
        type: "list",
        max: 4,
        itemLabel: "point",
        fields: [
          {
            key: "icon",
            label: "Icon",
            type: "select",
            options: opts([
              ["truck", "Delivery"],
              ["lock", "Secure"],
              ["gift", "Gift"],
              ["heart", "Heart"],
              ["calendar", "Calendar"],
              ["cake", "Cake"],
              ["star", "Star"],
              ["message", "Message"],
            ]),
          },
          { key: "title", label: "Title", type: "text", max: 40 },
          { key: "text", label: "Text", type: "text", max: 120 },
        ],
      },
      { key: "tone", label: "Background", type: "select", options: TONES },
    ],
  }),
  rich_text: def({
    label: "Text",
    description: "Headings, paragraphs, lists and links. Used for policy pages too.",
    schema: z.object({ heading: text(120), body: text(20_000), width: z.enum(["narrow", "wide"]) }),
    defaults: { heading: "", body: "Write something here.", width: "narrow" },
    fields: [
      { key: "heading", label: "Heading", type: "text", max: 120 },
      {
        key: "body",
        label: "Text",
        type: "richtext",
        rows: 14,
        max: 20_000,
        help: "## for a heading, - for a list, **bold**, *italics*, [link text](/page). A blank line starts a new paragraph.",
      },
      {
        key: "width",
        label: "Width",
        type: "select",
        options: opts([
          ["narrow", "Narrow (easy reading)"],
          ["wide", "Wide"],
        ]),
      },
    ],
  }),
  faq: def({
    label: "FAQ",
    description: "Questions and answers from Design, FAQs. Pick a group or show them all.",
    schema: z.object({ heading: text(80), group: text(60) }),
    defaults: { heading: "Questions", group: "" },
    fields: [
      { key: "heading", label: "Heading", type: "text", max: 80 },
      { key: "group", label: "Group", type: "text", max: 60, help: "Leave empty to show every group." },
    ],
  }),
  contact: def({
    label: "Contact",
    description: "How to reach you, from your store details in Settings.",
    schema: z.object({
      heading: text(80),
      body: text(600),
      showEmail: z.boolean(),
      showPhone: z.boolean(),
      showWhatsApp: z.boolean(),
      showArea: z.boolean(),
    }),
    defaults: {
      heading: "Get in touch",
      body: "We usually reply within one working day.",
      showEmail: true,
      showPhone: true,
      showWhatsApp: true,
      showArea: true,
    },
    fields: [
      { key: "heading", label: "Heading", type: "text", max: 80 },
      { key: "body", label: "Text", type: "textarea", rows: 3, max: 600 },
      { key: "showEmail", label: "Show email", type: "boolean" },
      { key: "showPhone", label: "Show phone", type: "boolean" },
      { key: "showWhatsApp", label: "Show WhatsApp", type: "boolean" },
      {
        key: "showArea",
        label: "Show the studio's area",
        type: "boolean",
        help: "Only the area, such as the suburb. The street address is sent with paid collection orders.",
      },
    ],
  }),
} as const;

export type SectionType = keyof typeof SECTIONS;
export const SECTION_TYPES = Object.keys(SECTIONS) as SectionType[];
export type SectionSettings<T extends SectionType> = z.infer<(typeof SECTIONS)[T]["schema"]>;

export interface PageSection {
  id: string;
  type: string;
  hidden?: boolean;
  settings: Record<string, unknown>;
}

export const isSectionType = (t: string): t is SectionType => Object.hasOwn(SECTIONS, t);

export function newSection(type: SectionType): PageSection {
  return {
    id: crypto.randomUUID(),
    type,
    settings: structuredClone(SECTIONS[type].defaults) as Record<string, unknown>,
  };
}

/** Check every section. Returns clean sections, or errors keyed by section id then field. */
export function validateSections(
  raw: unknown,
): { ok: true; sections: PageSection[] } | { ok: false; errors: Record<string, Record<string, string>> } {
  const list = z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        type: z.string(),
        hidden: z.boolean().optional(),
        settings: z.record(z.string(), z.unknown()),
      }),
    )
    .max(40)
    .safeParse(raw);
  if (!list.success)
    return { ok: false, errors: { page: { sections: "The page could not be read. Reload and try again." } } };
  const errors: Record<string, Record<string, string>> = {};
  const sections: PageSection[] = [];
  for (const s of list.data) {
    if (!isSectionType(s.type)) {
      errors[s.id] = { type: "Unknown section" };
      continue;
    }
    const parsed = (SECTIONS[s.type].schema as z.ZodType).safeParse({
      ...SECTIONS[s.type].defaults,
      ...s.settings,
    });
    if (!parsed.success) {
      errors[s.id] = Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message]));
      continue;
    }
    sections.push({
      id: s.id,
      type: s.type,
      ...(s.hidden ? { hidden: true } : {}),
      settings: parsed.data as Record<string, unknown>,
    });
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, sections };
}

/** Every media id the sections refer to, including those inside lists, for loading images in one query. */
export function sectionMediaIds(sections: PageSection[]): string[] {
  const ids = new Set<string>();
  const collect = (values: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(values)) {
      if (Array.isArray(v)) {
        for (const item of v) if (item && typeof item === "object") collect(item as Record<string, unknown>);
      } else if (k.endsWith("Id") && k !== "collectionId" && typeof v === "string" && v) ids.add(v);
    }
  };
  for (const s of sections) collect(s.settings);
  return [...ids];
}
