"use client";

import { ImagePlus, X } from "lucide-react";
import { useRef, useState } from "react";
import { uploadPhotoAction } from "./upload-actions";

/** Photos upload as soon as they are chosen, so placing the order never waits for them. */
export function PhotoUpload({
  value,
  onChange,
  max,
  label,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  max: number;
  label: string;
}) {
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  const add = async (files: File[]) => {
    setError("");
    setBusy(true);
    const ids = [...value];
    for (const f of files.slice(0, max - value.length)) {
      const form = new FormData();
      form.set("photo", f);
      try {
        const r = await uploadPhotoAction(form);
        if (r.ok && r.id) {
          const id = r.id;
          ids.push(id);
          setNames((n) => ({ ...n, [id]: f.name }));
          onChange([...ids]);
        } else setError(r.message);
      } catch {
        setError("The photo did not upload. Check your connection and try again.");
      }
    }
    if (files.length > max - value.length) setError(`Add up to ${max} photos.`);
    setBusy(false);
    if (input.current) input.current.value = "";
  };

  return (
    <div className="space-y-2">
      {value.length ? (
        <ul className="space-y-1 text-[14px]">
          {value.map((id, i) => (
            <li key={id} className="flex items-center justify-between gap-3 border border-line px-3 py-2">
              <span className="min-w-0 truncate">{names[id] ?? `Photo ${i + 1}`}</span>
              <button
                type="button"
                onClick={() => onChange(value.filter((v) => v !== id))}
                aria-label={`Remove photo ${i + 1}`}
              >
                <X size={16} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {value.length < max ? (
        <label className="flex cursor-pointer items-center justify-center gap-2 border border-dashed border-gold px-4 py-4 text-[14px] text-ink-soft has-[:focus-visible]:outline-2">
          <ImagePlus size={18} strokeWidth={1.5} aria-hidden />
          {busy ? "Uploading..." : value.length ? "Add another photo" : "Choose a photo"}
          <input
            ref={input}
            type="file"
            accept="image/*"
            multiple={max > 1}
            disabled={busy}
            aria-label={label}
            className="sr-only"
            onChange={(e) => add([...(e.target.files ?? [])])}
          />
        </label>
      ) : null}
      {error ? (
        <p role="alert" className="text-[13px] text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
