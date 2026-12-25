import { useEffect, useState } from "react";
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
      {!online && (
        <div
          role="status"
          aria-live="polite"
          className="border-b border-white/[0.08] bg-[#13151a] px-4 py-2.5"
        >
          <div className="mx-auto flex max-w-2xl items-center gap-2 text-[12px] text-[#8e94a0]">
            <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>Offline — connect to the internet to fetch or download videos.</span>
          </div>
        </div>
      )}

      {needRefresh && (
        <div
          role="alert"
          aria-live="polite"
          className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[110] mx-auto max-w-md"
        >
          <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.12] bg-[#13151a] p-2.5 pl-3.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <RefreshCw className="h-4 w-4 shrink-0 text-[#6366f1]" />
              <p className="text-[13px] font-medium text-[#f4f4f6]">Update available</p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => updateServiceWorker(true)}
                className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#6366f1] px-3.5 text-[13px] font-medium text-white transition hover:bg-[#5558e6]"
              >
                Refresh
              </button>
              <button
                type="button"
                onClick={() => setNeedRefresh(false)}
                aria-label="Dismiss update notification"
                className="grid min-h-[44px] min-w-[44px] place-items-center rounded-lg text-[#8e94a0] transition hover:bg-white/[0.06] hover:text-[#f4f4f6]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
