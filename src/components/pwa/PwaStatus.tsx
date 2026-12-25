import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { RefreshCw, WifiOff, X } from "lucide-react";
import { useRegisterSW } from "virtual:pwa-register/react";

export function PwaStatus() {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine
  );

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisterError(error: unknown) {
      console.error("[pwa] Service worker registration failed:", error);
    },
  });

  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  return (
    <>
      <AnimatePresence>
        {!online && (
          <motion.div
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-x-0 top-[max(0.5rem,env(safe-area-inset-top))] z-[110] flex justify-center px-4 pointer-events-none"
          >
            <div className="pointer-events-auto flex max-w-md items-center gap-2.5 rounded-2xl border border-amber-400/30 bg-[#1a1306]/95 px-4 py-2.5 text-[12px] font-medium text-amber-100 shadow-[0_20px_50px_-15px_rgba(0,0,0,.9)] backdrop-blur-xl">
              <WifiOff className="h-4 w-4 shrink-0 text-amber-300" />
              <span>You&apos;re offline. An internet connection is required to fetch or download videos.</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {needRefresh && (
          <motion.div
            role="alert"
            aria-live="polite"
            initial={{ opacity: 0, y: 20, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[110] mx-auto max-w-md sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2"
          >
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-violet-400/30 bg-[#070d1d]/95 p-3 pl-4 shadow-[0_30px_80px_-20px_rgba(0,0,0,.95)] backdrop-blur-2xl">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-violet-500/20 text-violet-200">
                  <RefreshCw className="h-4 w-4" />
                </span>
                <p className="text-[13px] font-medium text-white">
                  New update available
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => updateServiceWorker(true)}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[linear-gradient(100deg,#7C3AED,#3B82F6)] px-4 text-[13px] font-semibold text-white transition active:scale-[0.98]"
                >
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={() => setNeedRefresh(false)}
                  aria-label="Dismiss update notification"
                  className="grid min-h-[44px] min-w-[44px] place-items-center rounded-xl text-slate-400 transition hover:bg-white/[0.06] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
