import type { ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./lib/session";
import { supabaseConfigured } from "./lib/supabase";
import LoginPage from "./pages/Login";
import PendingPage from "./pages/Pending";
import HomePage from "./pages/Home";
import SettingsPage from "./pages/Settings";
import PiSetupPage from "./pages/PiSetup";

function Splash({ text = "Loading…" }: { text?: string }) {
  return <div className="grid min-h-dvh place-items-center text-sm text-muted">{text}</div>;
}

/** Route guard: signed in (Discord) -> approved -> optionally admin. */
function Guard({ need, children }: { need: "read" | "write"; children: ReactNode }) {
  const auth = useAuth();
  const loc = useLocation();
  if (auth.loading) return <Splash />;
  if (!auth.session) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  if (!auth.canRead) return <Navigate to="/pending" replace />;
  if (need === "write" && !auth.canWrite) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export default function App() {
  if (!supabaseConfigured) {
    return <Splash text="Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY. Set them in Vercel and redeploy." />;
  }
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/pending" element={<PendingPage />} />
      <Route path="/settings" element={<Guard need="write"><SettingsPage /></Guard>} />
      <Route path="/settings/pi-setup" element={<Guard need="write"><PiSetupPage /></Guard>} />
      <Route path="/" element={<Guard need="read"><HomePage /></Guard>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
