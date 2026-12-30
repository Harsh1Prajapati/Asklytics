import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Lock, LogOut, Save } from "lucide-react";
import { Link } from "react-router";

import { changePassword, getProfile, HttpApiError, updateProfile } from "@/lib/api";
import type { Profile } from "@/lib/api";
import { getToken } from "@/lib/auth";
import { Navbar } from "../components/navbar";
import { useTheme } from "../contexts/theme-context";
import { useMotionPageEffects } from "../hooks/use-motion-page-effects";
import { useSignOut } from "../hooks/use-sign-out";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong. Please try again.");

export function Settings() {
  const rootRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const titleBlockRef = useRef<HTMLDivElement>(null);
  const profileCardRef = useRef<HTMLDivElement>(null);
  const passwordCardRef = useRef<HTMLDivElement>(null);
  const preferencesCardRef = useRef<HTMLDivElement>(null);
  const sessionCardRef = useRef<HTMLDivElement>(null);

  useMotionPageEffects({
    root: rootRef,
    header: navRef,
    hero: { section: mainRef, layers: [titleBlockRef] },
    ctaBlocks: [
      profileCardRef,
      passwordCardRef,
      preferencesCardRef,
      sessionCardRef,
    ],
    parallaxInners: [{ section: rootRef, inner: mainRef }],
  });

  const { theme, toggleTheme } = useTheme();
  const signOut = useSignOut();
  const token = getToken();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [fullName, setFullName] = useState("");
  const [passwords, setPasswords] = useState({ current: "", next: "", confirm: "" });
  const [notice, setNotice] = useState<{ form: "profile" | "password"; ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!token) return;
    getProfile(token)
      .then((loaded) => {
        setProfile(loaded);
        setFullName(loaded.full_name ?? "");
      })
      .catch((error: unknown) => {
        if (error instanceof HttpApiError && error.status === 401) signOut();
        else setNotice({ form: "profile", ok: false, text: messageOf(error) });
      });
    // Load once per sign-in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const save = async (form: "profile" | "password", action: () => Promise<void>, done: string) => {
    setNotice(null);
    setSaving(true);
    try {
      await action();
      setNotice({ form, ok: true, text: done });
    } catch (error) {
      setNotice({ form, ok: false, text: messageOf(error) });
    } finally {
      setSaving(false);
    }
  };

  const saveProfile = (event: FormEvent) => {
    event.preventDefault();
    void save("profile", async () => setProfile(await updateProfile(token!, fullName)), "Name saved.");
  };

  const savePassword = (event: FormEvent) => {
    event.preventDefault();
    if (passwords.next !== passwords.confirm) {
      setNotice({ form: "password", ok: false, text: "The new passwords do not match." });
      return;
    }
    void save(
      "password",
      async () => {
        await changePassword(token!, passwords.current, passwords.next);
        setPasswords({ current: "", next: "", confirm: "" });
      },
      "Password changed.",
    );
  };

  const card = "bg-card border border-border rounded-xl p-6 shadow-sm";
  const field =
    "w-full rounded-lg border border-input bg-input-background px-4 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60";
  const button =
    "flex items-center gap-2 rounded-lg bg-primary px-5 py-2 text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50";
  const result = (form: "profile" | "password") =>
    notice?.form === form && (
      <span role="status" className={`text-sm ${notice.ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}`}>
        {notice.text}
      </span>
    );
  const locked = saving || !profile || profile.is_demo;

  return (
    <div ref={rootRef} className="min-h-screen bg-background">
      <Navbar ref={navRef} />

      <div ref={mainRef} className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
        <div ref={titleBlockRef} className="mb-8">
          <h1 className="mb-2">Settings</h1>
          <p className="text-muted-foreground">Your account and display</p>
        </div>

        <div className="space-y-6">
          {token ? (
            <>
              <div ref={profileCardRef}><form onSubmit={saveProfile} className={`${card} space-y-4`}>
                <h3>Profile</h3>
                {profile?.is_demo && (
                  <p className="text-sm text-muted-foreground">
                    You are using the shared demo account, so its details cannot be changed.
                  </p>
                )}
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block text-sm">
                    <span className="mb-2 block">Username</span>
                    <input className={field} value={profile?.username ?? "Loading…"} disabled />
                  </label>
                  <label className="block text-sm">
                    <span className="mb-2 block">Email</span>
                    <input className={field} value={profile?.email ?? "Loading…"} disabled />
                  </label>
                </div>
                <label className="block text-sm">
                  <span className="mb-2 block">Full name</span>
                  <input
                    className={field}
                    value={fullName}
                    maxLength={160}
                    autoComplete="name"
                    disabled={locked}
                    onChange={(e) => setFullName(e.target.value)}
                  />
                </label>
                <div className="flex flex-wrap items-center gap-4">
                  <button type="submit" className={button} disabled={locked}>
                    <Save className="h-4 w-4" />
                    Save name
                  </button>
                  {result("profile")}
                </div>
              </form></div>

              <div ref={passwordCardRef}><form onSubmit={savePassword} className={`${card} space-y-4`}>
                <h3>Change password</h3>
                {(
                  [
                    ["current", "Current password", "current-password"],
                    ["next", "New password (at least 8 characters)", "new-password"],
                    ["confirm", "New password again", "new-password"],
                  ] as const
                ).map(([key, label, autoComplete]) => (
                  <label key={key} className="block text-sm">
                    <span className="mb-2 block">{label}</span>
                    <input
                      type="password"
                      className={field}
                      required
                      minLength={key === "current" ? 1 : 8}
                      autoComplete={autoComplete}
                      value={passwords[key]}
                      disabled={locked}
                      onChange={(e) => setPasswords({ ...passwords, [key]: e.target.value })}
                    />
                  </label>
                ))}
                <div className="flex flex-wrap items-center gap-4">
                  <button type="submit" className={button} disabled={locked}>
                    <Lock className="h-4 w-4" />
                    Change password
                  </button>
                  {result("password")}
                </div>
              </form></div>
            </>
          ) : (
            <div className={card}>
              <h3 className="mb-2">You are not logged in</h3>
              <p className="mb-4 text-sm text-muted-foreground">
                CSV, Excel and JSON files work without an account. Log in to upload PDFs and images.
              </p>
              <Link to="/login" className={`${button} w-max`}>
                Log in
              </Link>
            </div>
          )}

          <div ref={preferencesCardRef} className={`${card} flex items-center justify-between gap-4`}>
            <div>
              <h3 className="mb-1">Dark mode</h3>
              <p className="text-sm text-muted-foreground">Use dark colours on this device</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={theme === "dark"}
              aria-label="Dark mode"
              onClick={toggleTheme}
              className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${theme === "dark" ? "bg-primary" : "bg-switch-background"}`}
            >
              <span
                className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${theme === "dark" ? "translate-x-5" : ""}`}
              />
            </button>
          </div>

          {token && (
            <div ref={sessionCardRef} className={card}>
              <h3 className="mb-2">Log out</h3>
              <p className="mb-4 text-sm text-muted-foreground">
                This also removes your file, chat and history from this browser.
              </p>
              <button
                type="button"
                onClick={signOut}
                className="flex items-center gap-2 rounded-lg border border-destructive/40 px-5 py-2 text-destructive hover:bg-destructive/10"
              >
                <LogOut className="h-4 w-4" />
                Log out
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
