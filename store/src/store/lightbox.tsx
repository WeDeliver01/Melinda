"use client";

import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { Children, type ReactNode, useRef, useState } from "react";

interface Photo {
  src: string;
  alt: string;
  caption: string;
}

/** A grid of photos that open larger. Arrow keys move between them and Escape closes. */
export function Lightbox({
  photos,
  className,
  children,
}: {
  photos: Photo[];
  className?: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [at, setAt] = useState(0);
  const go = (dir: 1 | -1) => setAt((i) => (i + dir + photos.length) % photos.length);
  const photo = photos[at];
  const btn = "flex h-11 w-11 items-center justify-center bg-paper/80 text-ink hover:bg-paper";
  return (
    <>
      <ul className={className}>
        {Children.map(children, (child, i) => (
          <li>
            <button
              type="button"
              className="block w-full cursor-zoom-in"
              onClick={() => {
                setAt(i);
                dialog.current?.showModal();
              }}
            >
              {child}
            </button>
          </li>
        ))}
      </ul>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes a dialog; the click is for the backdrop */}
      <dialog
        ref={dialog}
        aria-label="Photo"
        className="m-auto max-h-none max-w-none bg-transparent backdrop:bg-black/80"
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") go(1);
          if (e.key === "ArrowLeft") go(-1);
        }}
      >
        {photo ? (
          <figure className="relative">
            {/* biome-ignore lint/performance/noImgElement: served pre-sized from /media */}
            <img
              src={photo.src}
              alt={photo.alt}
              className="photo-frame max-h-[88dvh] max-w-[94vw] object-contain"
            />
            {photo.caption ? (
              <figcaption className="bg-paper px-4 pb-3 text-center text-ink">{photo.caption}</figcaption>
            ) : null}
            <button
              type="button"
              aria-label="Close"
              onClick={() => dialog.current?.close()}
              className={`${btn} absolute top-3 right-3`}
            >
              <X size={20} strokeWidth={1.4} />
            </button>
            <button
              type="button"
              aria-label="Previous photo"
              onClick={() => go(-1)}
              className={`${btn} absolute top-1/2 left-3 -translate-y-1/2`}
            >
              <ChevronLeft size={22} strokeWidth={1.4} />
            </button>
            <button
              type="button"
              aria-label="Next photo"
              onClick={() => go(1)}
              className={`${btn} absolute top-1/2 right-3 -translate-y-1/2`}
            >
              <ChevronRight size={22} strokeWidth={1.4} />
            </button>
          </figure>
        ) : null}
      </dialog>
    </>
  );
}
