// Builds the files the "Prepare an SD card" page writes onto a freshly flashed
// Raspberry Pi OS card's boot partition (the "bootfs" drive). Pure functions
// here; the page does the browser file-system access.

export interface SdOptions {
  deviceName: string;
  hostname: string;
  wifiSsid: string;
  wifiPassword: string;
  wifiCountry: string; // ISO 3166 alpha-2, e.g. US
  timeZone: string; // IANA
  user: string;
  passHash: string; // sha512-crypt "$6$..."
  enableSsh: boolean;
  supabaseUrl: string;
  supabaseKey: string;
  webUrl: string;
  deviceSecret: string;
}

/** Single-quoted shell literal ('it'\''s'). */
export function shq(v: string): string {
  return `'${v.replace(/'/g, `'\\''`)}'`;
}

export function configEnv(o: SdOptions): string {
  const kv: [string, string][] = [
    ["PI_HOSTNAME", o.hostname],
    ["PI_USER", o.user],
    ["PI_PASS_HASH", o.passHash],
    ["ENABLE_SSH", o.enableSsh ? "1" : "0"],
    ["WIFI_SSID", o.wifiSsid],
    ["WIFI_PASSWORD", o.wifiPassword],
    ["WIFI_COUNTRY", o.wifiCountry.toUpperCase()],
    ["TIMEZONE", o.timeZone],
    ["PICAL_SUPABASE_URL", o.supabaseUrl],
    ["PICAL_SUPABASE_KEY", o.supabaseKey],
    ["PICAL_WEB_URL", o.webUrl],
    ["PICAL_GROUP_MODE", "lanes"],
    ["DEVICE_SECRET", o.deviceSecret],
  ];
  return [
    "# Pi Calendar setup, written by the website's SD card installer.",
    "# Deleted automatically once the Pi has finished installing.",
    ...kv.map(([k, v]) => `${k}=${shq(v)}`),
    "",
  ].join("\n");
}

const FIRSTRUN = "/boot/firmware/picalendar/firstrun.sh";
const RUN_ARGS = `systemd.run=${FIRSTRUN} systemd.run_success_action=reboot systemd.unit=kernel-command-line.target`;

/** cmdline.txt with our first-run hook appended (replacing any earlier hook). */
export function withFirstRun(cmdline: string): string {
  const line = cmdline.split(/\r?\n/)[0].replace(/\s+systemd\.run.*$/, "").trim();
  return `${line} ${RUN_ARGS}\n`;
}

/** cloud-init user-data (newer Raspberry Pi OS images ship a user-data file on bootfs). */
export function cloudInitUserData(o: SdOptions): string {
  const j = JSON.stringify; // JSON strings are valid YAML scalars
  return [
    "#cloud-config",
    "# Written by the Pi Calendar SD card installer.",
    `hostname: ${j(o.hostname)}`,
    "manage_etc_hosts: true",
    `timezone: ${j(o.timeZone)}`,
    "users:",
    `  - name: ${j(o.user)}`,
    "    groups: users,adm,dialout,audio,netdev,video,plugdev,input,gpio,render,sudo",
    "    shell: /bin/bash",
    "    lock_passwd: false",
    `    passwd: ${j(o.passHash)}`,
    "    sudo: ALL=(ALL) NOPASSWD:ALL",
    `ssh_pwauth: ${o.enableSsh ? "true" : "false"}`,
    ...(o.enableSsh ? ["enable_ssh: true"] : []),
    "runcmd:",
    `  - [bash, ${FIRSTRUN}, --cloud-init]`,
    "",
  ].join("\n");
}

export function cloudInitNetworkConfig(o: SdOptions): string {
  const j = JSON.stringify;
  return [
    "network:",
    "  version: 2",
    "  wifis:",
    "    wlan0:",
    "      dhcp4: true",
    "      optional: true",
    `      regulatory-domain: ${j(o.wifiCountry.toUpperCase())}`,
    "      access-points:",
    `        ${j(o.wifiSsid)}:`,
    o.wifiPassword ? `          password: ${j(o.wifiPassword)}` : "          {}",
    "",
  ].join("\n");
}

// The Pi app and setup scripts, bundled into the website at build time so the
// card gets everything it needs (no git access required on the Pi).
const appFiles = import.meta.glob("../../../pi/picalendar/*.py", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const setupFiles = import.meta.glob(
  ["../../../pi/setup/install.sh", "../../../pi/setup/picalendar.service", "../../../pi/setup/picalendar.env.example",
   "../../../pi/setup/firstrun.sh", "../../../pi/setup/firstboot.sh"],
  { query: "?raw", import: "default", eager: true },
) as Record<string, string>;

/** path on bootfs -> contents (relative to the boot partition root). */
export function cardFiles(o: SdOptions, cloudInit: boolean): Record<string, string> {
  const base = (p: string) => p.split("/").pop()!;
  const files: Record<string, string> = { "picalendar/config.env": configEnv(o) };
  for (const [p, body] of Object.entries(setupFiles)) {
    const name = base(p);
    if (name === "firstrun.sh" || name === "firstboot.sh") files[`picalendar/${name}`] = body;
    else files[`picalendar/app/setup/${name}`] = body;
  }
  for (const [p, body] of Object.entries(appFiles)) files[`picalendar/app/picalendar/${base(p)}`] = body;
  if (cloudInit) {
    files["user-data"] = cloudInitUserData(o);
    files["network-config"] = cloudInitNetworkConfig(o);
  }
  return files;
}

export function randomHex(bytes = 32): string {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A readable random password (no look-alike characters). */
export function randomPassword(len = 12): string {
  const a = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  return [...crypto.getRandomValues(new Uint8Array(len))].map((b) => a[b % a.length]).join("");
}
