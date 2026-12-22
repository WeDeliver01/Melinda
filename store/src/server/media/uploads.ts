import "server-only";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, inArray, isNull, lt } from "drizzle-orm";
import sharp from "sharp";
import { type DbOrTx, schema } from "@/db/client";
import { mediaDir, readUploadedImage } from "./store";

/** Customer photos live apart from the public images and are only served to the admin. */
const KEEP_UNUSED_DAYS = 90;
const MAX_EDGE = 2_400;

export const uploadPath = (id: string) => join(mediaDir(), "private", `${id}.webp`);

export async function saveUpload(db: DbOrTx, file: File): Promise<string> {
  const { input } = await readUploadedImage(file);
  // Re-encoding drops location data and anything hidden in the file.
  const out = await sharp(input)
    .rotate()
    .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 88 })
    .toBuffer();
  const [row] = await db
    .insert(schema.uploads)
    .values({ originalName: file.name.slice(0, 200) })
    .returning({ id: schema.uploads.id });
  await mkdir(join(mediaDir(), "private"), { recursive: true });
  await writeFile(uploadPath(row!.id), out);
  return row!.id;
}

const removeFiles = (ids: string[]) =>
  Promise.all(ids.map((id) => rm(uploadPath(id), { force: true })));

/** Delete the photos of these orders and enquiries, for a privacy request. */
export async function deleteUploadsOf(db: DbOrTx, ownerIds: string[]): Promise<void> {
  if (!ownerIds.length) return;
  const gone = await db
    .delete(schema.uploads)
    .where(inArray(schema.uploads.ownerId, ownerIds))
    .returning({ id: schema.uploads.id });
  await removeFiles(gone.map((u) => u.id));
}

export async function pruneUploads(db: DbOrTx, now = new Date()): Promise<void> {
  const before = new Date(now.getTime() - KEEP_UNUSED_DAYS * 86_400_000);
  const gone = await db
    .delete(schema.uploads)
    .where(and(isNull(schema.uploads.ownerId), lt(schema.uploads.createdAt, before)))
    .returning({ id: schema.uploads.id });
  await removeFiles(gone.map((u) => u.id));
}
