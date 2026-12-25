import { Link } from "react-router-dom";
import { cn } from "../../lib/format";

export function Logo({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <Link
      to="/"
      className={cn("inline-flex min-h-[44px] items-center gap-2.5", className)}
      aria-label="vidPlex home"
    >
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#6366f1]">
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" aria-hidden>
          <path d="M8 5.5 17.5 12 8 18.5V5.5Z" fill="white" />
        </svg>
      </span>
      {!compact && (
        <span className="text-[16px] font-semibold tracking-[-0.02em] text-[#f4f4f6]">
          vidPlex
        </span>
      )}
    </Link>
  );
}
