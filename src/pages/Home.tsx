import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, Download, Link2, SlidersHorizontal } from "lucide-react";
import { Downloader } from "../components/home/Downloader";
import { cn } from "../lib/format";

const STEPS = [
  { icon: Link2, title: "1. Paste link", desc: "Copy any public video URL or share straight from mobile." },
  { icon: SlidersHorizontal, title: "2. Pick format", desc: "Choose MP4 resolution, MP3/M4A bitrate, and audio language." },
  { icon: Download, title: "3. Save file", desc: "Merged on-device or streamed directly with no watermarks." },
];

const FAQS = [
  {
    q: "Which platforms and formats are supported?",
    a: "YouTube, Instagram, TikTok, X, Vimeo, Facebook, and direct media links. Export as MP4 video (up to 4K when available) or MP3/M4A audio.",
  },
  {
    q: "How does multi-audio language selection work?",
    a: "When a video includes dubbed or alternate audio tracks, vidPlex lists them automatically so you can download in your preferred language.",
  },
  {
    q: "Why install vidPlex as an app?",
    a: "Installing adds vidPlex to your home screen for full-screen launch and lets you share links straight from YouTube or your browser on Android.",
  },
];

export function Home() {
  const [faqOpen, setFaqOpen] = useState(false);

  return (
    <div className="mx-auto w-full max-w-2xl space-y-8 px-4 pb-12 pt-6 sm:px-6 sm:pt-10">
      <Downloader />

      {/* Compact 3-Step Strip */}
      <section aria-label="How it works" className="grid gap-2.5 sm:grid-cols-3">
        {STEPS.map(({ icon: Icon, title, desc }) => (
          <div
            key={title}
            className="rounded-2xl border border-white/[0.08] bg-[#13151a]/70 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]"
          >
            <div className="flex items-center gap-2">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[#6366f1]/15 text-[#6366f1]">
                <Icon className="h-3.5 w-3.5" />
              </span>
              <h2 className="text-[13px] font-semibold text-[#f4f4f6]">{title}</h2>
            </div>
            <p className="mt-2 text-[12px] leading-relaxed text-[#8e94a0]">{desc}</p>
          </div>
        ))}
      </section>

      {/* Collapsible FAQ */}
      <section aria-label="Frequently asked questions" className="rounded-2xl border border-white/[0.08] bg-[#13151a]/70">
        <button
          type="button"
          onClick={() => setFaqOpen((open) => !open)}
          aria-expanded={faqOpen}
          className="flex min-h-[48px] w-full items-center justify-between px-4 py-3 text-left text-[13px] font-medium text-[#f4f4f6] transition hover:bg-white/[0.02]"
        >
          <span>How it works &amp; FAQ</span>
          <ChevronDown
            className={cn(
              "h-4 w-4 shrink-0 text-[#8e94a0] transition-transform duration-200",
              faqOpen && "rotate-180"
            )}
          />
        </button>

        <AnimatePresence initial={false}>
          {faqOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="overflow-hidden"
            >
              <div className="divide-y divide-white/[0.06] border-t border-white/[0.06] px-4">
                {FAQS.map((item) => (
                  <div key={item.q} className="py-3">
                    <p className="text-[13px] font-medium text-[#f4f4f6]">{item.q}</p>
                    <p className="mt-1 text-[12px] leading-relaxed text-[#8e94a0]">{item.a}</p>
                  </div>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </section>
    </div>
  );
}
