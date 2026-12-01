import { Navigate } from "react-router-dom";
import { useAuth } from "@/lib/session";
import DiscordLoginButton from "@/components/DiscordLoginButton";

export default function LoginPage() {
  const auth = useAuth();
  if (!auth.loading && auth.session) return <Navigate to={auth.canRead ? "/" : "/pending"} replace />;
  const urlError = new URLSearchParams(window.location.search).get("error_description");
  const error = auth.error ?? urlError;
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-panel p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-accent text-2xl font-bold text-white">π</div>
        <h1 className="text-xl font-semibold">Pi Calendar</h1>
        <p className="mt-2 text-sm text-muted">Your calendars on the web, your phone, and your Pi display.</p>
        {error && <p className="mt-4 rounded-lg bg-red-500/10 p-2 text-sm text-red-600">{error}</p>}
        <DiscordLoginButton />
      </div>
    </main>
  );
}
