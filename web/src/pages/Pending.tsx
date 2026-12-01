import { Navigate } from "react-router-dom";
import { useAuth } from "@/lib/session";

export default function PendingPage() {
  const auth = useAuth();
  if (auth.loading) return null;
  if (!auth.session) return <Navigate to="/login" replace />;
  if (auth.canRead) return <Navigate to="/" replace />;
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-panel p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-accent text-2xl font-bold text-white">π</div>
        <h1 className="text-xl font-semibold">Waiting for approval</h1>
        <p className="mt-2 text-sm text-muted">
          You&apos;re signed in as <b>{auth.profile?.name ?? auth.session.user.email}</b>. An admin needs to approve your
          account before you can see the calendar.
        </p>
        {auth.error && <p className="mt-3 rounded-lg bg-red-500/10 p-2 text-sm text-red-600">{auth.error}</p>}
        <div className="mt-6 flex justify-center gap-2">
          <button onClick={auth.refresh} className="rounded-lg border border-line px-4 py-2 text-sm hover:bg-line">Check again</button>
          <button onClick={auth.signOut} className="rounded-lg px-4 py-2 text-sm text-muted hover:bg-line">Sign out</button>
        </div>
      </div>
    </main>
  );
}
