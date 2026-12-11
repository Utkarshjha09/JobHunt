import * as Crypto from "expo-crypto";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { ApiError, api, loadSession, setGuestPreview, setToken, setUnauthorizedHandler } from "./api";

import { GUEST_PREVIEW_ENABLED, GUEST_USER } from "./guestPreview";

type User = { id: string; email: string; name: string; onboarded: boolean; hasPassword?: boolean };
type AuthState = {
  ready: boolean;
  user: User | null;
  isGuest: boolean;
  continueAsGuest: () => void;
  signIn: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  /** Opens Google in a browser; resolves false if the user closed it. */
  signInWithGoogle: () => Promise<boolean>;
  signOut: () => Promise<void>;
  /** Marks sign-up setup as finished; the main app opens. */
  finishOnboarding: () => Promise<void>;
};

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);

  const signOutRealSession = useCallback(async () => {
    await setToken(null);
    setUser(null);
  }, []);

  async function signOut() {
    if (user !== GUEST_USER) return signOutRealSession();
    setGuestPreview(false);
    setUser(null);
  }

  useEffect(() => {
    setUnauthorizedHandler(() => void signOutRealSession());
    (async () => {
      const { token } = await loadSession();
      if (token) {
        try {
          setUser(await api<User>("/me"));
        } catch {
          // offline or expired: the login screen will show
        }
      }
      setReady(true);
    })();
  }, [signOutRealSession]);

  function continueAsGuest() {
    if (!GUEST_PREVIEW_ENABLED || user) return;
    setGuestPreview(true);
    setUser(GUEST_USER);
  }

  async function finish(res: { token: string; user: User }) {
    await setToken(res.token);
    setUser(res.user);
  }

  /**
   * Google sign-in through Supabase Auth (PKCE). The verifier never leaves this function, so a code
   * caught on the way back to the app is useless to anyone else. The server swaps code + verifier
   * with Supabase, checks the Google identity and returns this app's own session token.
   */
  async function signInWithGoogle() {
    const verifier = (Crypto.randomUUID() + Crypto.randomUUID()).replace(/-/g, ""); // 64 random hex chars
    const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, {
      encoding: Crypto.CryptoEncoding.BASE64,
    });
    const challenge = digest.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const returnTo = Linking.createURL("login");
    const { url } = await api<{ url: string }>(
      `/auth/google/url?redirect=${encodeURIComponent(returnTo)}&challenge=${challenge}`,
    );
    const res = await WebBrowser.openAuthSessionAsync(url, returnTo);
    if (res.type !== "success") return false; // closed the browser
    // Supabase puts the result in the query, or (for some errors) in the #fragment.
    const [beforeHash, hash = ""] = res.url.split("#");
    const params = new URLSearchParams(hash);
    for (const [k, v] of Object.entries(Linking.parse(beforeHash).queryParams ?? {})) {
      if (typeof v === "string") params.set(k, v);
    }
    const code = params.get("code");
    if (!code) {
      const why = params.get("error_description") ?? params.get("error");
      if (why === "access_denied" || /cancel|denied/i.test(why ?? "")) return false;
      throw new ApiError(why ? `Google sign-in failed: ${why.replace(/\+/g, " ")}` : "Google sign-in didn't finish. Try again.");
    }
    await finish(await api("/auth/supabase", { body: { code, codeVerifier: verifier } }));
    return true;
  }

  return (
    <Ctx.Provider
      value={{
        ready,
        user,
        isGuest: user === GUEST_USER,
        continueAsGuest,
        signOut,
        finishOnboarding: async () => setUser(await api<User>("/me", { method: "PUT", body: { onboarded: true } })),
        signIn: async (email, password) => finish(await api("/auth/login", { body: { email, password } })),
        register: async (name, email, password) => finish(await api("/auth/register", { body: { name, email, password } })),
        signInWithGoogle,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
