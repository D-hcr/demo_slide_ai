// Starts the local renderer. Without a .dev.vars here, the token comes from the app's .env.local.
import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"

const root = new URL("../", import.meta.url)
const extra = process.argv.slice(2)
const args = ["dev", "--local", "--port", "8788", ...extra]

if (
  !extra.includes("--env-file")
  && !existsSync(new URL(".dev.vars", root))
  && existsSync(new URL("../../.env.local", root))
) {
  args.push("--env-file", "../../.env.local")
}

const child = spawn("wrangler", args, {
  cwd: fileURLToPath(root),
  stdio: "inherit",
  shell: process.platform === "win32",
})
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal))
child.on("exit", (code) => process.exit(code ?? 0))
