import { Link, useLocation } from "react-router-dom";
import { History } from "lucide-react";
import { Logo } from "./Logo";
import { InstallPromptButton } from "../pwa/InstallPromptButton";
import { cn } from "../../lib/format";

export function Navbar() {
  const location = useLocation();
  const onDashboard = location.pathname.startsWith("/dashboard");

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-[#0b0c0e]/75 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
      <div className="mx-auto flex h-14 w-full max-w-2xl items-center justify-between gap-2 px-4 sm:px-6">
        <Logo />
        <div className="flex items-center gap-2">
          <Link
            to={onDashboard ? "/" : "/dashboard"}
            className={cn(
              "inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition",
              onDashboard
                ? "bg-white/[0.08] text-[#f4f4f6]"
                : "text-[#8e94a0] hover:bg-white/[0.05] hover:text-[#f4f4f6]"
            )}
          >
            <History className="h-4 w-4 shrink-0" />
            <span>{onDashboard ? "Downloader" : "History"}</span>
          </Link>
          <InstallPromptButton compact />
        </div>
      </div>
    </header>
  );
}
