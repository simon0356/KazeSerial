// Repair the Linux .deb packages produced by the Tauri bundler.
//
// The Tauri bundler writes the current user's UID/GID into the ar headers of
// the .deb. The ar format only allows 6 characters for these fields, so users
// with a large UID/GID (e.g. domain accounts) get a corrupted package that
// apt/dpkg refuse to read. This script finds such packages and repacks them
// with dpkg-deb from the staging directory left by Tauri, owned by root.
//
// It runs automatically after `npm run tauri ...` (npm "posttauri" hook).
// It does nothing on CI, outside Linux, or when no .deb has been built.
import { execFileSync } from "node:child_process";
import { cpSync, chmodSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

if (process.env.CI || process.platform !== "linux") process.exit(0);

const bundleDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "src-tauri/target/release/bundle/deb",
);
if (!existsSync(bundleDir)) process.exit(0);

const isReadable = (deb) => {
  try {
    execFileSync("dpkg-deb", ["--info", deb], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

try {
  execFileSync("dpkg-deb", ["--version"], { stdio: "ignore" });
} catch {
  console.warn("fix-deb: dpkg-deb not found, .deb packages were not checked");
  process.exit(0);
}

for (const name of readdirSync(bundleDir).filter((n) => n.endsWith(".deb"))) {
  const deb = join(bundleDir, name);
  if (isReadable(deb)) continue;

  const staging = deb.slice(0, -".deb".length);
  if (!existsSync(join(staging, "control")) || !existsSync(join(staging, "data"))) {
    console.error(`fix-deb: ${deb} is corrupted and no staging directory was found`);
    process.exit(1);
  }

  console.log(`fix-deb: repacking corrupted ${deb}`);
  const root = mkdtempSync(join(tmpdir(), "fix-deb-"));
  try {
    cpSync(join(staging, "data"), root, { recursive: true });
    cpSync(join(staging, "control"), join(root, "DEBIAN"), { recursive: true });
    chmodSync(join(root, "DEBIAN"), 0o755);
    execFileSync("dpkg-deb", ["--root-owner-group", "--build", root, deb], { stdio: "inherit" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }

  if (!isReadable(deb)) {
    console.error(`fix-deb: ${deb} is still unreadable after repacking`);
    process.exit(1);
  }
}
