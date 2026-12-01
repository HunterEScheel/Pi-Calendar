import LoginButton from "@/components/LoginButton";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="min-h-dvh grid place-items-center p-6">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-panel p-8 shadow-sm text-center">
        <div className="mx-auto mb-4 h-14 w-14 rounded-2xl bg-accent text-white grid place-items-center text-2xl font-bold">π</div>
        <h1 className="text-xl font-semibold">Pi Calendar</h1>
        <p className="mt-2 text-sm text-muted">
          Sign in with Google to sync your calendars to the web, your phone, and your Pi display.
        </p>
        {error && (
          <p className="mt-4 rounded-lg bg-red-500/10 p-2 text-sm text-red-600">
            {error === "no_refresh_token"
              ? "Google did not grant offline access. Please try again and accept all permissions."
              : `Sign-in failed: ${error}`}
          </p>
        )}
        <LoginButton />
      </div>
    </main>
  );
}
