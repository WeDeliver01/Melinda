import { type NextRequest, NextResponse } from "next/server";
import { redirectFor } from "@/content/redirects";
import { indexingAllowed, NOINDEX_HEADER } from "@/server/seo/indexing";

const SESSION_COOKIES = ["__Host-mk_session", "mk_session"];

/**
 * Sends addresses of the old website to their new page, sends signed-out visitors to the right
 * sign-in page, and adds a noindex header while SITE_INDEXING is off (a temporary address). The
 * real access check happens on the server in requireAdmin and requireCustomer: this only saves a
 * round trip.
 */
export function proxy(request: NextRequest) {
  const response = route(request);
  if (!indexingAllowed()) response.headers.set("X-Robots-Tag", NOINDEX_HEADER);
  return response;
}

function route(request: NextRequest): NextResponse {
  const path = request.nextUrl.pathname;
  const to = (pathname: string, search: string, status: 307 | 308) => {
    const url = request.nextUrl.clone();
    url.pathname = pathname;
    url.search = search;
    return NextResponse.redirect(url, status);
  };
  const moved = redirectFor(path);
  if (moved) return to(moved, request.nextUrl.search, 308);
  const signedIn = SESSION_COOKIES.some((name) => request.cookies.has(name));
  if (signedIn) return NextResponse.next({ request });
  if (path.startsWith("/admin") && path !== "/admin/login") return to("/admin/login", "", 307);
  const open = path === "/account/login" || path.startsWith("/account/link/");
  if ((path === "/account" || path.startsWith("/account/")) && !open)
    return to("/account/login", `?next=${encodeURIComponent(path)}`, 307);
  return NextResponse.next({ request });
}

export const config = {
  // Everything except build assets, so the noindex header covers pages, photos and robots.txt.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
