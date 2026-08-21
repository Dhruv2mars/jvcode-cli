import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const tag = `v${packageJson.version}`;

if (process.argv.includes("--print")) {
  process.stdout.write(`${tag}\n`);
} else {
  execFileSync("git", ["tag", "-a", tag, "-m", tag], { stdio: "inherit" });
  process.stdout.write(`created ${tag}\n`);
}
