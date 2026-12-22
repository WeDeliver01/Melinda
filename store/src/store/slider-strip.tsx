"use client";

import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

/** Photos side by side in a scrolling strip. Swipe, use the arrows, or let it move by itself. */
export function SliderStrip({ seconds, children }: { seconds: number; children: ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  const [playing, setPlaying] = useState(false);
  const [held, setHeld] = useState(false);

  const step = useCallback((dir: 1 | -1) => {
    const el = ref.current;
    const slide = el?.firstElementChild;
    if (!el || !slide) return;
    const w = slide.getBoundingClientRect().width;
    const end = el.scrollWidth - el.clientWidth;
    const next =
      dir === 1 && el.scrollLeft >= end - 4
        ? 0
        : dir === -1 && el.scrollLeft <= 4
          ? end
          : el.scrollLeft + dir * w;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: next, behavior: still ? "auto" : "smooth" });
  }, []);

  // Starts after load, and never for visitors who ask for less motion.
  useEffect(() => {
    if (seconds > 0 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPlaying(true);
  }, [seconds]);

  useEffect(() => {
    if (!playing || held || seconds < 1) return;
    const t = setInterval(() => {
      if (!document.hidden) step(1);
    }, seconds * 1000);
    return () => clearInterval(t);
  }, [playing, held, seconds, step]);

  const arrow =
    "absolute top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center bg-paper/80 text-ink transition hover:bg-paper";
  return (
    <section
      className="relative"
      aria-label="Photos of our work"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <ul
        ref={ref}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling area needs keyboard access
        tabIndex={0}
        aria-label="Photos"
        className="scroll-hidden flex snap-x snap-mandatory gap-[5px] overflow-x-auto"
      >
        {children}
      </ul>
      <button
        type="button"
        aria-label="Previous photo"
        onClick={() => step(-1)}
        className={`${arrow} left-0`}
      >
        <ChevronLeft size={22} strokeWidth={1.4} />
      </button>
      <button type="button" aria-label="Next photo" onClick={() => step(1)} className={`${arrow} right-0`}>
        <ChevronRight size={22} strokeWidth={1.4} />
      </button>
      {seconds > 0 ? (
        <button
          type="button"
          aria-label={playing ? "Pause the photos" : "Play the photos"}
          onClick={() => setPlaying((p) => !p)}
          className="absolute right-2 bottom-2 z-10 flex h-9 w-9 items-center justify-center bg-paper/80 text-ink hover:bg-paper"
        >
          {playing ? <Pause size={15} strokeWidth={1.4} /> : <Play size={15} strokeWidth={1.4} />}
        </button>
      ) : null}
    </section>
  );
}
