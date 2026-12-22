/** Addresses of the old WordPress site that people and search engines still use. */
const MOVED: Record<string, string> = {
  "/about-me": "/pages/about",
  "/weddings": "/pages/weddings",
  "/gallery": "/pages/gallery",
  "/contact": "/pages/contact",
  "/general-enquiry": "/enquiry",
  "/wedding-cake-enquiry": "/enquiry",
  "/terms-and-conditions": "/pages/terms",
  "/privacy-policy": "/pages/privacy",
  "/my-account": "/account",
  "/checkout_page": "/checkout",
  "/hello-world": "/",
  "/sample-page": "/",
  "/footer": "/",
};

/** Categories whose address changed along with their spelling. */
const COLLECTIONS: Record<string, string> = { favors: "favours", macaron: "macarons" };

/** The new address for an old one, or null. Old addresses may end in a slash. */
export function redirectFor(pathname: string): string | null {
  const path = pathname.toLowerCase().replace(/\/+$/, "") || "/";
  const moved = MOVED[path];
  if (moved) return moved;
  const product = /^\/product\/([a-z0-9-]+)$/.exec(path);
  // The old shop numbered rebuilt products: /product/cupcakes-2/ is now /products/cupcakes.
  if (product) return `/products/${product[1]!.replace(/-\d$/, "")}`;
  const category = /^\/product-category\/(?:[a-z0-9-]+\/)*([a-z0-9-]+)$/.exec(path);
  if (category) return `/collections/${COLLECTIONS[category[1]!] ?? category[1]}`;
  if (/^\/my-account\//.test(path)) return "/account";
  return null;
}
