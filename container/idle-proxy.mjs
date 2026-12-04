// Runs `rea mcp` and passes stdio through unchanged. When no MCP message has moved in
// either direction for the given time and no client request is still open, it stops
// REA, so the container of an idle agent session ends and `--rm` removes it.
// MCP stdio framing is one JSON-RPC message per line.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const parse = (text) => {
  const m = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(text.trim());
  if (!m) return NaN;
  return Number(m[1]) * { "": 1, s: 1, m: 60, h: 3600, d: 86400 }[m[2]] * 1000;
};
const limitMs = parse(process.argv[2] ?? "");
if (!(limitMs > 0)) {
  console.error(`rea-container: REA_IDLE_TIMEOUT must be a number with optional s, m, h or d suffix, got "${process.argv[2]}"`);
  process.exit(2);
}

const child = spawn("rea", ["mcp"], { stdio: ["pipe", "pipe", "inherit"] });
const pending = new Set(); // ids of client requests without a response yet
let timer;

const arm = () => {
  clearTimeout(timer);
  if (pending.size === 0) timer = setTimeout(stop, limitMs);
};
const stop = () => {
  console.error(`rea-container: no MCP activity for ${process.argv[2]}, stopping REA (REA_IDLE_TIMEOUT)`);
  child.kill("SIGTERM");
  setTimeout(() => child.kill("SIGKILL"), 10_000).unref();
};
const key = (id) => JSON.stringify(id);
const inspect = (line, fromClient) => {
  try {
    const msgs = [JSON.parse(line)].flat();
    for (const m of msgs) {
      if (m === null || typeof m !== "object" || m.id === undefined || m.id === null) continue;
      if (fromClient && typeof m.method === "string") pending.add(key(m.id));
      else if (!fromClient && m.method === undefined) pending.delete(key(m.id));
    }
  } catch {
    // Not JSON: still counts as activity.
  }
  arm();
};

createInterface({ input: process.stdin, crlfDelay: Infinity }).on("line", (line) => {
  inspect(line, true);
  child.stdin.write(line + "\n");
}).on("close", () => child.stdin.end());

createInterface({ input: child.stdout, crlfDelay: Infinity }).on("line", (line) => {
  inspect(line, false);
  process.stdout.write(line + "\n");
});

child.stdin.on("error", () => {});
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code, signal) => {
  clearTimeout(timer);
  process.exit(code ?? (signal ? 0 : 1));
});
arm();
