import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export function releaseVersion({ now, sha, override }) {
  if (typeof override === "string" && override.trim()) return override.trim();
  const ist = new Date(now.getTime() + 330 * 60 * 1000);
  const yyyy = ist.getUTCFullYear();
  const mm = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(ist.getUTCDate()).padStart(2, "0");
  const short = typeof sha === "string" ? sha.trim() : "";
  return `${yyyy}.${mm}.${dd}+${short || "unknown"}`;
}

function escapeAttr(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function stampHtml(html, version) {
  const tag = /<meta\s+name="stockflow-version"\s+content="[^"]*"\s*\/?>/g;
  const matches = html.match(tag) || [];
  if (matches.length !== 1) {
    throw new Error(`Expected exactly one stockflow-version meta tag, found ${matches.length}`);
  }
  return html.replace(tag, () => `<meta name="stockflow-version" content="${escapeAttr(version)}">`);
}

function findStockflowHtml(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...findStockflowHtml(full));
    else if (entry.name === "stockflow.html") found.push(full);
  }
  return found;
}

export function buildVersion() {
  const override = process.env.STOCKFLOW_RELEASE;
  let sha = "";
  try {
    sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    sha = "";
  }
  return releaseVersion({ now: new Date(), sha, override });
}

function main() {
  const version = buildVersion();
  const dist = path.resolve("dist");
  const files = existsSync(dist) ? findStockflowHtml(dist) : [];
  if (files.length === 0) {
    console.error("stamp-version: no stockflow.html found under dist/ (run the build first)");
    process.exit(1);
  }
  for (const file of files) {
    writeFileSync(file, stampHtml(readFileSync(file, "utf8"), version));
    console.log(`stockflow version ${version} -> ${path.relative(process.cwd(), file)}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
