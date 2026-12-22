import type { InputHTMLAttributes } from "react";
import { cn } from "@/ui/cn";

export const fieldClass =
  "h-12 w-full border border-line bg-paper px-3.5 text-[15px] text-ink placeholder:text-muted/70 focus:border-gold focus:outline-none focus:ring-1 focus:ring-gold aria-[invalid=true]:border-danger read-only:bg-mist read-only:text-ink-soft";

export function TextField({
  label,
  error,
  className,
  ...rest
}: { label: string; error?: string; className?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1.5 block text-[13px] text-ink-soft">{label}</span>
      <input aria-invalid={error ? true : undefined} className={fieldClass} {...rest} />
      {error ? <span className="mt-1 block text-[12px] text-danger">{error}</span> : null}
    </label>
  );
}
