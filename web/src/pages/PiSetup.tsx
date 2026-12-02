import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import { localTimeZone } from "@/lib/time";
import { sha512crypt } from "@/lib/sha512crypt";
import { cardFiles, randomHex, randomPassword, sha256Hex, withFirstRun } from "@/lib/sdcard";

// File System Access API (Chrome / Edge desktop). Not in TypeScript's DOM lib yet.
declare global {
  interface Window {
    showDirectoryPicker?: (opts?: { mode?: "read" | "readwrite"; id?: string }) => Promise<FileSystemDirectoryHandle>;
  }
}

const COUNTRIES = ["US", "CA", "GB", "IE", "AU", "NZ", "DE", "FR", "NL", "SE", "NO", "DK", "ES", "IT", "MX", "JP"];

type Step = "form" | "writing" | "done";

async function writeFile(root: FileSystemDirectoryHandle, path: string, contents: string) {
  const parts = path.split("/");
  let dir = root;
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
  const fh = await dir.getFileHandle(parts[parts.length - 1], { create: true });
  const w = await fh.createWritable();
  // Unix line endings: the Pi runs these as shell scripts.
  await w.write(contents.replace(/\r\n/g, "\n"));
  await w.close();
}

async function exists(root: FileSystemDirectoryHandle, name: string) {
  try {
    await root.getFileHandle(name);
    return true;
  } catch {
    return false;
  }
}

export default function PiSetupPage() {
  const supported = typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";
  const timeZones = useMemo(
    () => (typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [localTimeZone()]),
    [],
  );

  const [deviceName, setDeviceName] = useState("Kitchen");
  const [ssid, setSsid] = useState("");
  const [wifiPassword, setWifiPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [country, setCountry] = useState("US");
  const [timeZone, setTimeZone] = useState(localTimeZone());
  const [hostname, setHostname] = useState("picalendar");
  const [enableSsh, setEnableSsh] = useState(false);
  const [user, setUser] = useState("pi");
  const [loginPassword, setLoginPassword] = useState(() => randomPassword());
  const [step, setStep] = useState<Step>("form");
  const [progress, setProgress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"classic" | "cloud-init">("classic");
  const [registered, setRegistered] = useState(false);

  const hostnameOk = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(hostname);
  const ready = ssid.trim() && deviceName.trim() && hostnameOk && user.trim() && loginPassword.length >= 6;

  const run = async () => {
    setError(null);
    let root: FileSystemDirectoryHandle;
    try {
      root = await window.showDirectoryPicker!({ mode: "readwrite", id: "picalendar-bootfs" });
    } catch {
      return; // picker cancelled
    }
    setStep("writing");
    try {
      setProgress("Checking the card…");
      if (!(await exists(root, "cmdline.txt")) || !(await exists(root, "config.txt"))) {
        throw new Error("That folder isn't a Raspberry Pi boot partition. Pick the drive called “bootfs” (it contains cmdline.txt and config.txt).");
      }
      const cloudInit = await exists(root, "user-data");
      setMode(cloudInit ? "cloud-init" : "classic");

      setProgress("Preparing settings…");
      const secret = randomHex(32);
      const passHash = await sha512crypt(loginPassword);
      const files = cardFiles(
        {
          deviceName: deviceName.trim(),
          hostname,
          wifiSsid: ssid,
          wifiPassword,
          wifiCountry: country,
          timeZone,
          user: user.trim(),
          passHash,
          enableSsh,
          supabaseUrl: import.meta.env.VITE_SUPABASE_URL,
          supabaseKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
          webUrl: window.location.origin,
          deviceSecret: secret,
        },
        cloudInit,
      );

      const names = Object.keys(files);
      for (const [i, path] of names.entries()) {
        setProgress(`Writing files (${i + 1}/${names.length})…`);
        await writeFile(root, path, files[path]);
      }
      if (!cloudInit) {
        setProgress("Adding the first-boot step…");
        const cmdline = await (await (await root.getFileHandle("cmdline.txt")).getFile()).text();
        await writeFile(root, "cmdline.txt", withFirstRun(cmdline));
      }

      setProgress("Registering the display…");
      const { error: regErr } = await supabase.rpc("preregister_device", {
        secret_hash: await sha256Hex(secret),
        device_name: deviceName.trim(),
        tz: timeZone,
      });
      setRegistered(!regErr);
      if (regErr) {
        // The card still works: the Pi will show a pairing code instead.
        setError(`The card is ready, but registering the display failed (${regErr.message}). It will show a pairing code to enter under Settings → Pi displays.`);
      }
      setStep("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong writing to the card.");
      setStep("form");
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6 p-4 pb-16 pt-[max(1rem,env(safe-area-inset-top))]">
      <div className="flex items-center gap-3">
        <Link to="/settings" className="rounded-lg px-2 py-1 hover:bg-line">← Settings</Link>
        <h1 className="text-xl font-semibold">Prepare an SD card</h1>
      </div>

      {step === "done" ? (
        <section className="space-y-3 rounded-2xl border border-line bg-panel p-5">
          <h2 className="text-lg font-semibold text-green-600">✓ The card is ready</h2>
          {error && <p className="rounded-lg bg-amber-500/10 p-2 text-sm text-amber-700">{error}</p>}
          <ol className="list-decimal space-y-1.5 pl-5 text-sm">
            <li>Eject the SD card safely and put it in the Pi.</li>
            <li>Connect the display, then power the Pi on. No keyboard needed.</li>
            <li>
              The first start takes <b>10–20 minutes</b> on a Pi Zero W: it restarts once, joins “{ssid}”, installs
              everything, and restarts again. Progress messages show on screen.
            </li>
            <li>
              {registered
                ? <>Then the calendar appears on its own. It&apos;s already linked to your account as “{deviceName}”.</>
                : <>Then it shows a 6-character code: enter it under Settings → Pi displays.</>}
            </li>
          </ol>
          {enableSsh && (
            <p className="rounded-lg bg-line/60 p-2 text-sm">
              SSH login: <code>ssh {user}@{hostname}.local</code>, password <code>{loginPassword}</code>. Save it now; it isn't
              shown again.
            </p>
          )}
          <p className="text-xs text-muted">
            Card type: {mode === "cloud-init" ? "newer image (cloud-init)" : "classic image (first-run script)"}. The Wi-Fi
            password and device key are deleted from the card once setup finishes.
          </p>
          <div className="flex gap-2">
            <button className="rounded-lg border border-line px-4 py-2 text-sm hover:bg-line" onClick={() => {
              setStep("form");
              setError(null);
              setLoginPassword(randomPassword());
            }}>
              Prepare another card
            </button>
            <Link to="/settings" className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white">Done</Link>
          </div>
        </section>
      ) : (
        <>
          <section className="rounded-2xl border border-line bg-panel p-4 text-sm">
            <h2 className="mb-2 font-semibold">1. Flash the card</h2>
            <ol className="list-decimal space-y-1 pl-5">
              <li>Install <b>Raspberry Pi Imager</b> (raspberrypi.com/software) and insert the SD card.</li>
              <li>Device: <b>Raspberry Pi Zero</b>. OS: <b>Raspberry Pi OS (other) → Raspberry Pi OS Lite (32-bit)</b>.</li>
              <li>When it asks to apply OS customisation settings, choose <b>No</b>. This page does that part.</li>
              <li>After it finishes, take the card out and put it back in so the <b>bootfs</b> drive shows up.</li>
            </ol>
          </section>

          <section className="space-y-3 rounded-2xl border border-line bg-panel p-4">
            <h2 className="font-semibold">2. Settings</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs text-muted">
                Display name
                <input value={deviceName} onChange={(e) => setDeviceName(e.target.value)} maxLength={64} />
              </label>
              <label className="text-xs text-muted">
                Time zone
                <select value={timeZone} onChange={(e) => setTimeZone(e.target.value)}>
                  {!timeZones.includes(timeZone) && <option>{timeZone}</option>}
                  {timeZones.map((tz) => <option key={tz}>{tz}</option>)}
                </select>
              </label>
              <label className="text-xs text-muted">
                Wi-Fi name (SSID)
                <input value={ssid} onChange={(e) => setSsid(e.target.value)} autoComplete="off" placeholder="Your network" />
              </label>
              <label className="text-xs text-muted">
                Wi-Fi password
                <div className="flex gap-1">
                  <input type={showPw ? "text" : "password"} value={wifiPassword} onChange={(e) => setWifiPassword(e.target.value)} autoComplete="new-password" placeholder="Leave empty for an open network" />
                  <button type="button" className="shrink-0 rounded-lg border border-line px-2 text-xs" onClick={() => setShowPw((v) => !v)}>
                    {showPw ? "Hide" : "Show"}
                  </button>
                </div>
              </label>
              <label className="text-xs text-muted">
                Wi-Fi country
                <select value={country} onChange={(e) => setCountry(e.target.value)}>
                  {COUNTRIES.map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label className="text-xs text-muted">
                Network name for the Pi
                <input value={hostname} onChange={(e) => setHostname(e.target.value.toLowerCase())} maxLength={63} />
                {!hostnameOk && <span className="text-red-600">Letters, numbers and dashes only.</span>}
              </label>
            </div>
            <p className="text-xs text-muted">The Pi Zero W only supports 2.4 GHz Wi-Fi.</p>

            <details className="rounded-lg border border-line p-3 text-sm">
              <summary className="cursor-pointer select-none">Advanced: remote login (SSH)</summary>
              <label className="mt-3 flex items-center gap-2">
                <input type="checkbox" className="!w-4 h-4 !p-0" checked={enableSsh} onChange={(e) => setEnableSsh(e.target.checked)} />
                Allow logging in over the network (for troubleshooting)
              </label>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <label className="text-xs text-muted">
                  Username
                  <input value={user} onChange={(e) => setUser(e.target.value.toLowerCase())} maxLength={32} />
                </label>
                <label className="text-xs text-muted">
                  Password
                  <input value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} />
                </label>
              </div>
              <p className="mt-1 text-xs text-muted">A login account is always created (Raspberry Pi OS requires one); only its hash goes on the card.</p>
            </details>
          </section>

          <section className="space-y-3 rounded-2xl border border-line bg-panel p-4">
            <h2 className="font-semibold">3. Write to the card</h2>
            {!supported ? (
              <p className="rounded-lg bg-amber-500/10 p-2 text-sm text-amber-700">
                This step needs <b>Chrome</b> or <b>Edge</b> on a computer (it writes files to the SD card). Open this page there.
              </p>
            ) : (
              <p className="text-sm text-muted">
                Click below and choose the <b>bootfs</b> drive. Your browser will ask to allow editing that folder.
              </p>
            )}
            {error && <p className="rounded-lg bg-red-500/10 p-2 text-sm text-red-600">{error}</p>}
            <button
              disabled={!supported || !ready || step === "writing"}
              onClick={run}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {step === "writing" ? progress || "Writing…" : "Choose SD card and write"}
            </button>
          </section>
        </>
      )}
    </div>
  );
}
