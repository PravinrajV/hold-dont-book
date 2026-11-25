// Copies the shared hold capability (holds/) into every hold site: each folder at the repo
// root whose public/ has a hold-config.json. The copies are byte-for-byte the same files,
// so a site adds only its own config, instructions, page and data. Each site's .gitignore
// is rewritten to list the copies, so git tracks the capability once, in holds/.
// The official agent runtime is copied the same way into hold sites that don't track it.
//   node scripts/sync-holds.mjs          copy
//   node scripts/sync-holds.mjs --check  exit 1 if any copy differs from holds/
import { readdirSync, statSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { configProblems } from "../holds/check-config.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const HOLDS = join(root, "holds");
const RUNTIME = join(root, "shop", "public", "runtime");
const check = process.argv.includes("--check");

function files(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...files(full));
    else out.push(full);
  }
  return out.sort();
}

/** The shared files and where each goes inside a site. The schema stays in holds/. */
export function sharedFiles() {
  return ["public", "server", "functions"].flatMap((part) => files(join(HOLDS, part)).map((src) => ({ src, rel: relative(HOLDS, src) })));
}

/** Hold sites: top-level folders with public/hold-config.json. */
export function holdSites() {
  return readdirSync(root).filter((name) => !name.startsWith(".") && name !== "holds" && name !== "node_modules"
    && existsSync(join(root, name, "public", "hold-config.json"))).sort();
}

function tracked(path) {
  try {
    execFileSync("git", ["ls-files", "--error-unmatch", path], { cwd: root, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

let differ = 0;
let invalid = 0;
for (const site of holdSites()) {
  const problems = configProblems(JSON.parse(readFileSync(join(root, site, "public", "hold-config.json"), "utf8")));
  if (problems.length) {
    console.error(`${site}/public/hold-config.json has problems, so nothing was copied into ${site}:\n  ${problems.join("\n  ")}`);
    invalid += 1;
    continue;
  }
  const copies = sharedFiles().map(({ src, rel }) => ({ src, dest: join(root, site, rel) }));
  const runtimeTracked = tracked(join(site, "public", "runtime", "index.js"));
  if (!runtimeTracked && join(root, site, "public", "runtime") !== RUNTIME) {
    for (const src of files(RUNTIME)) copies.push({ src, dest: join(root, site, "public", "runtime", relative(RUNTIME, src)) });
  }
  for (const { src, dest } of copies) {
    const bytes = readFileSync(src);
    const same = existsSync(dest) && Buffer.compare(readFileSync(dest), bytes) === 0;
    if (same) continue;
    differ += 1;
    if (check) {
      console.error(`differs: ${relative(root, dest)}`);
      continue;
    }
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, bytes);
  }
  if (!check) {
    const ignore = [
      "# Written by scripts/sync-holds.mjs. These are copies of holds/, so git tracks them once, there.",
      ...sharedFiles().map(({ rel }) => `/${rel.split("\\").join("/").replace(/[[\]*?]/g, (c) => `\\${c}`)}`),
      ...(runtimeTracked ? [] : ["/public/runtime/"]),
    ];
    writeFileSync(join(root, site, ".gitignore"), `${ignore.join("\n")}\n`);
  }
}
if (invalid) process.exit(1);
if (check) {
  console.log(differ ? `${differ} copies differ from holds/` : `All hold sites match holds/: ${holdSites().join(", ")}`);
  process.exit(differ ? 1 : 0);
}
console.log(`Synced holds/ into ${holdSites().join(", ")} (${differ} files written).`);
