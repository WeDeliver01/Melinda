import { readFile } from "node:fs/promises";
import { getAdmin } from "@/server/auth/admin";
import { uploadPath } from "@/server/media/uploads";

/** A photo a customer sent with an order or enquiry. Only for the signed-in admin. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await getAdmin()) || !/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
  try {
    return new Response(await readFile(uploadPath(id)), {
      headers: { "content-type": "image/webp", "cache-control": "private, max-age=3600" },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
