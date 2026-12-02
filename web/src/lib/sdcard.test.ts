import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { cardFiles, cloudInitNetworkConfig, configEnv, shq, withFirstRun, type SdOptions } from "./sdcard";

const opts: SdOptions = {
  deviceName: "Kitchen",
  hostname: "picalendar",
  wifiSsid: `Bob's "Home" WiFi $HOME`,
  wifiPassword: `p@ss'w0rd \`x\` $(id)`,
  wifiCountry: "us",
  timeZone: "America/Chicago",
  user: "pi",
  passHash: "$6$abc$def",
  enableSsh: true,
  supabaseUrl: "https://ref.supabase.co",
  supabaseKey: "anon-key",
  webUrl: "https://example.vercel.app",
  deviceSecret: "ab".repeat(32),
};

test("config.env round-trips through bash unchanged (quotes, $, backticks)", () => {
  const dir = mkdtempSync(join(tmpdir(), "sd-"));
  const f = join(dir, "config.env");
  writeFileSync(f, configEnv(opts));
  const out = execFileSync("bash", ["-c", `. "${f}"; printf '%s\\n%s\\n%s\\n%s' "$WIFI_SSID" "$WIFI_PASSWORD" "$PI_PASS_HASH" "$WIFI_COUNTRY"`]).toString();
  expect(out.split("\n")).toEqual([opts.wifiSsid, opts.wifiPassword, opts.passHash, "US"]);
  expect(shq("it's")).toBe(`'it'\\''s'`);
});

test("cmdline.txt gets exactly one first-run hook", () => {
  const orig = "console=serial0,115200 console=tty1 root=PARTUUID=1234-02 rootfstype=ext4 fsck.repair=yes rootwait\n";
  const once = withFirstRun(orig);
  expect(once).toMatch(/rootwait systemd\.run=\/boot\/firmware\/picalendar\/firstrun\.sh systemd\.run_success_action=reboot systemd\.unit=kernel-command-line\.target\n$/);
  expect(withFirstRun(once)).toBe(once);
});

test("card contents: app, scripts, and cloud-init files only when asked", () => {
  const classic = cardFiles(opts, false);
  expect(Object.keys(classic)).toEqual(expect.arrayContaining([
    "picalendar/config.env", "picalendar/firstrun.sh", "picalendar/firstboot.sh",
    "picalendar/app/setup/install.sh", "picalendar/app/setup/picalendar.service",
    "picalendar/app/picalendar/main.py", "picalendar/app/picalendar/render.py",
  ]));
  expect(classic["user-data"]).toBeUndefined();
  const ci = cardFiles(opts, true);
  expect(ci["user-data"]).toContain("runcmd:");
  expect(cloudInitNetworkConfig(opts)).toContain(`${JSON.stringify(opts.wifiSsid)}:`);
});
