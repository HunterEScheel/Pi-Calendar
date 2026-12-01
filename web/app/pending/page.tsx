import { redirect } from "next/navigation";
import { getSession, supabaseAdmin } from "@/lib/supabase/server";
import { displayName } from "@/lib/auth";

export default async function PendingPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.canRead) redirect("/");
  if (!session.profile) {
    // Signed in before the users table existed: record them so an admin can approve.
    await supabaseAdmin().from("users").upsert(
      { id: session.user.id, email: session.user.email ?? null, name: displayName(session.user) },
      { onConflict: "id" },
    );
  }
  return (
    <main className="min-h-dvh grid place-items-center p-6">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-panel p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-accent text-2xl font-bold text-white">π</div>
        <h1 className="text-xl font-semibold">Waiting for approval</h1>
        <p className="mt-2 text-sm text-muted">
          You&apos;re signed in as <b>{session.profile?.name ?? session.user.email}</b>. An admin needs to approve your
          account before you can see the calendar.
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <a href="/" className="rounded-lg border border-line px-4 py-2 text-sm hover:bg-line">Check again</a>
          <form action="/auth/signout" method="post">
            <button className="rounded-lg px-4 py-2 text-sm text-muted hover:bg-line">Sign out</button>
          </form>
        </div>
      </div>
    </main>
  );
}
