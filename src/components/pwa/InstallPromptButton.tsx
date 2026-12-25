import { useEffect, useState } from "react";
import { Download, MonitorDown, PlusSquare, Share, X } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { cn } from "../../lib/format";

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: "accepted" | "dismissed";
    platform: string;
  }>;
  prompt(): Promise<void>;
}

function isStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: fullscreen)").matches ||
    nav.standalone === true
  );
}

function isIosDevice(): boolean {
  if (typeof window === "undefined") return false;
  const ua = window.navigator.userAgent;
  const isIosUa = /iPad|iPhone|iPod/.test(ua);
  const isIpadOs =
    window.navigator.platform === "MacIntel" && window.navigator.maxTouchPoints > 1;
  return isIosUa || isIpadOs;
}

interface InstallPromptButtonProps {
  className?: string;
  compact?: boolean;
  fullWidth?: boolean;
  onInstalled?: () => void;
}

export function InstallPromptButton({
  className,
  compact = false,
  fullWidth = false,
  onInstalled,
}: InstallPromptButtonProps) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState<boolean>(() => isStandaloneMode());
  const [isIos] = useState<boolean>(() => isIosDevice());
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(() => {
    const mql = window.matchMedia("(display-mode: standalone)");
    const handleDisplayModeChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setInstalled(true);
        setDeferredPrompt(null);
      }
    };

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
      setGuideOpen(false);
      onInstalled?.();
    };

    mql.addEventListener("change", handleDisplayModeChange);
    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);

    return () => {
      mql.removeEventListener("change", handleDisplayModeChange);
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, [onInstalled]);

  // Automatically hide once installed or running standalone.
  if (installed) return null;

  const handleClick = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === "accepted") {
        setDeferredPrompt(null);
      }
      return;
    }

    setGuideOpen(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        aria-label="Install vidPlex app"
        className={cn(
          "inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-full border border-violet-400/35 bg-violet-500/[0.15] px-3.5 text-[13px] font-semibold text-violet-100 shadow-[inset_0_1px_0_rgba(255,255,255,.14)] transition hover:border-violet-300/50 hover:bg-violet-500/[0.24] hover:text-white active:scale-[0.98]",
          compact && "px-3 text-[12px]",
          fullWidth && "w-full rounded-2xl",
          className
        )}
      >
        <Download className="h-4 w-4 shrink-0 text-violet-300" />
        <span className={cn(compact ? "sm:hidden" : "hidden")}>Install</span>
        <span className={cn(compact ? "hidden sm:inline" : "inline")}>Install App</span>
      </button>

      <AnimatePresence>
        {guideOpen && (
          <div className="fixed inset-0 z-[120] flex items-end justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center">
            <motion.button
              type="button"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setGuideOpen(false)}
              className="absolute inset-0 bg-[#01030a]/75 backdrop-blur-sm"
              aria-label="Close install instructions"
            />
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="install-guide-title"
              initial={{ opacity: 0, y: 20, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 16, scale: 0.98 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="relative z-10 w-full max-w-sm rounded-3xl border border-white/[0.12] bg-[#070d1d]/95 p-5 text-left shadow-[0_40px_100px_-20px_rgba(0,0,0,.95)] backdrop-blur-2xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2
                    id="install-guide-title"
                    className="text-[16px] font-semibold text-white"
                  >
                    {isIos ? "Install vidPlex on iPhone / iPad" : "Install vidPlex"}
                  </h2>
                  <p className="mt-1 text-[13px] leading-relaxed text-slate-400">
                    Add vidPlex to your device for a fast, full-screen app experience.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setGuideOpen(false)}
                  className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-xl text-slate-400 transition hover:bg-white/[0.06] hover:text-white"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {isIos ? (
                <div className="mt-4 space-y-2.5">
                  <div className="flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-violet-500/15 text-violet-200">
                      <Share className="h-4 w-4" />
                    </span>
                    <p className="text-[13px] text-slate-200">
                      Tap the <span className="font-semibold text-white">Share</span> icon in Safari&apos;s toolbar
                    </p>
                  </div>
                  <div className="flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-cyan-500/15 text-cyan-200">
                      <PlusSquare className="h-4 w-4" />
                    </span>
                    <p className="text-[13px] text-slate-200">
                      Choose <span className="font-semibold text-white">Add to Home Screen</span>
                    </p>
                  </div>
                </div>
              ) : (
                <div className="mt-4 space-y-2.5">
                  <div className="flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-violet-500/15 text-violet-200">
                      <MonitorDown className="h-4 w-4" />
                    </span>
                    <p className="text-[13px] text-slate-200">
                      Open your browser menu or address bar and select{" "}
                      <span className="font-semibold text-white">Install vidPlex</span> (or{" "}
                      <span className="font-semibold text-white">Add to Home Screen</span>).
                    </p>
                  </div>
                  <p className="px-1 text-[11px] leading-relaxed text-slate-500">
                    The one-click native install dialog appears automatically in HTTPS production builds
                    (or <code className="text-slate-400">pnpm run preview</code>) once the PNG icons in{" "}
                    <code className="text-slate-400">public/icons/</code> are added.
                  </p>
                </div>
              )}

              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="mt-4 inline-flex min-h-[44px] w-full items-center justify-center rounded-2xl bg-[linear-gradient(100deg,#7C3AED_0%,#6D28D9_32%,#3B82F6_72%,#06B6D4_100%)] text-[14px] font-semibold text-white transition active:scale-[0.98]"
              >
                Got it
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
