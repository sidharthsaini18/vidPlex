import { Outlet } from "react-router-dom";
import { Toaster } from "react-hot-toast";
import { Navbar } from "./Navbar";
import { PwaStatus } from "../pwa/PwaStatus";

export function Layout() {
  return (
    <div className="relative flex min-h-dvh flex-col overflow-x-hidden bg-[#0b0c0e] pb-[env(safe-area-inset-bottom)] text-[#f4f4f6]">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-[radial-gradient(60%_55%_at_50%_0%,rgba(99,102,241,0.11),transparent_75%)]"
      />
      <Navbar />
      <PwaStatus />
      <main className="relative z-10 flex-1">
        <Outlet />
      </main>
      <Toaster
        position="bottom-center"
        gutter={8}
        containerStyle={{
          zIndex: 200,
          bottom: "max(16px, env(safe-area-inset-bottom))",
        }}
        toastOptions={{
          duration: 3600,
          style: {
            background: "#13151a",
            color: "#f4f4f6",
            border: "1px solid rgba(255, 255, 255, 0.1)",
            borderRadius: "12px",
            padding: "10px 14px",
            fontSize: "13px",
            boxShadow: "none",
          },
          success: { iconTheme: { primary: "#6366f1", secondary: "#f4f4f6" } },
          error: { iconTheme: { primary: "#f43f5e", secondary: "#f4f4f6" } },
        }}
      />
    </div>
  );
}
