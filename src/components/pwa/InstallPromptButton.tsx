import { useEffect, useState } from "react";
import { Download, MonitorDown, PlusSquare, Share, X } from "lucide-react";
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
  onInstalled?: () => void;
}

export function InstallPromptButton({
  className,
  compact = false,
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
          "inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#13151a] px-3 text-[13px] font-medium text-[#f4f4f6] transition hover:bg-[#1a1d24] active:scale-[0.98]",
          compact && "px-3",
          className
        )}
      >
        <Download className="h-4 w-4 shrink-0 text-[#6366f1]" />
        <span>Install App</span>
      </button>

      {guideOpen && (
        <div className="fixed inset-0 z-[120] flex items-end justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center">
          <button
            type="button"
            onClick={() => setGuideOpen(false)}
            className="absolute inset-0 bg-black/75"
            aria-label="Close install instructions"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-guide-title"
            className="relative z-10 w-full max-w-sm rounded-2xl border border-white/[0.1] bg-[#13151a] p-5 text-left"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="install-guide-title" className="text-[15px] font-semibold text-[#f4f4f6]">
                  {isIos ? "Install vidPlex on iOS" : "Install vidPlex"}
                </h2>
                <p className="mt-1 text-[13px] leading-relaxed text-[#8e94a0]">
                  Add vidPlex to your home screen for full-screen standalone access.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-lg text-[#8e94a0] transition hover:bg-white/[0.06] hover:text-[#f4f4f6]"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIos ? (
              <div className="mt-4 space-y-2">
                <div className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#0b0c0e] p-3">
                  <Share className="h-4 w-4 shrink-0 text-[#6366f1]" />
                  <p className="text-[13px] text-[#f4f4f6]">
                    Tap <span className="font-semibold">Share</span> in Safari&apos;s toolbar
                  </p>
                </div>
                <div className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#0b0c0e] p-3">
                  <PlusSquare className="h-4 w-4 shrink-0 text-[#6366f1]" />
                  <p className="text-[13px] text-[#f4f4f6]">
                    Select <span className="font-semibold">Add to Home Screen</span>
                  </p>
                </div>
              </div>
            ) : (
              <div className="mt-4 rounded-xl border border-white/[0.08] bg-[#0b0c0e] p-3">
                <div className="flex items-start gap-3">
                  <MonitorDown className="mt-0.5 h-4 w-4 shrink-0 text-[#6366f1]" />
                  <p className="text-[13px] leading-relaxed text-[#f4f4f6]">
                    Open your browser menu or address bar and select{" "}
                    <span className="font-semibold">Install vidPlex</span>.
                  </p>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setGuideOpen(false)}
              className="mt-4 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#6366f1] text-[14px] font-medium text-white transition hover:bg-[#5558e6] active:scale-[0.99]"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
