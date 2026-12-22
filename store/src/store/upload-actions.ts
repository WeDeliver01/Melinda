"use server";

import { getDb } from "@/db/client";
import { isUserError } from "@/server/errors";
import { logger } from "@/server/logger";
import { saveUpload } from "@/server/media/uploads";
import { limitStore } from "./action";

export interface UploadResult {
  ok: boolean;
  message: string;
  id?: string;
}

/** Store one customer photo. It is private: only the bakery can open it. */
export async function uploadPhotoAction(form: FormData): Promise<UploadResult> {
  const blocked = await limitStore("uploadPhoto");
  if (blocked) return { ok: false, message: blocked.message };
  const file = form.get("photo");
  if (!(file instanceof File) || !file.size) return { ok: false, message: "Choose a photo." };
  try {
    return { ok: true, message: "", id: await saveUpload(getDb(), file) };
  } catch (err) {
    if (isUserError(err)) return { ok: false, message: err.message };
    logger.error({ err }, "customer photo upload failed");
    return { ok: false, message: "The photo did not upload. Please try again." };
  }
}
