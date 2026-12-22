// Resize original photos for the repository: node scripts/prepare-seed-images.mjs <folder of originals>
// The store makes its own smaller sizes on import, so one good copy of each photo is enough.
import { mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const from = process.argv[2];
if (!from) throw new Error("Give the folder of original photos.");
const to = path.join(import.meta.dirname, "..", "seed", "images");
await mkdir(to, { recursive: true });
let bytes = 0;
for (const f of await readdir(from)) {
  if (!/\.(jpe?g|png|webp)$/i.test(f)) continue;
  try {
    const info = await sharp(path.join(from, f))
      .rotate()
      .resize(2000, 2000, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toFile(path.join(to, `${f.replace(/\.[^.]+$/, "")}.webp`));
    bytes += info.size;
  } catch (err) {
    console.warn(`skipped ${f}: ${err.message}`);
  }
}
console.log(`${(bytes / 1e6).toFixed(1)} MB in seed/images`);
