import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { canRead, canWrite, hasDiscord, type Profile } from "./auth";

interface AuthState {
  loading: boolean;
  session: Session | null;
  profile: Profile | null;
  canRead: boolean;
  canWrite: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadProfile = async (s: Session | null) => {
    setSession(s);
    setError(null);
    if (!s) {
      setProfile(null);
      setLoading(false);
      return;
    }
    if (!hasDiscord(s.user)) {
      await supabase.auth.signOut();
      setError("Please sign in with Discord.");
      setProfile(null);
      setLoading(false);
      return;
    }
    // Creates the users row on first sign-in (unapproved) and returns current flags.
    const { data, error } = await supabase.rpc("register_me");
    if (error) setError(error.message);
    setProfile((data as Profile) ?? null);
    setLoading(false);
  };

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => loadProfile(data.session));
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") {
        // Defer: calling Supabase inside this callback can deadlock the auth lock.
        setTimeout(() => loadProfile(s), 0);
      } else {
        setSession(s);
      }
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const value: AuthState = {
    loading,
    session,
    profile,
    canRead: canRead(profile),
    canWrite: canWrite(profile),
    error,
    refresh: () => supabase.auth.getSession().then(({ data }) => loadProfile(data.session)),
    signOut: async () => {
      await supabase.auth.signOut();
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
