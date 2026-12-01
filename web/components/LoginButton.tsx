"use client";
import { supabaseBrowser } from "@/lib/supabase/client";

export default function LoginButton() {
  const signIn = () =>
    supabaseBrowser().auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
        scopes: "https://www.googleapis.com/auth/calendar",
        // offline + consent => Google returns a refresh token for background polling.
        queryParams: { access_type: "offline", prompt: "consent" },
      },
    });
  return (
    <button onClick={signIn} className="mt-6 w-full rounded-xl bg-accent px-4 py-2.5 font-medium text-white hover:opacity-90">
      Continue with Google
    </button>
  );
}
