#!/usr/bin/env node
import { readFileSync, unlinkSync, openSync, writeSync, mkdirSync, renameSync, chmodSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DISTILL_SYSTEM_PROMPT, glioraServer, resolveClaudeLauncher, runBoundedChild, resultEnvelopeFromStream, distillCaptureEnabled, captureDistillStream, canonicalJson } from "./lib.mjs";
const markerPath = process.argv[2];
if (!markerPath) process.exit(0);
let marker;
try {
  marker = JSON.parse(readFileSync(markerPath, "utf8"));
} catch {
  if (markerPath.endsWith(".json.inflight")) {
    try {
      renameSync(markerPath, markerPath.slice(0, -".inflight".length));
    } catch {
    }
  }
  process.exit(0);
}
const transcriptPath = marker.transcriptPath;
const sessionId = marker.sessionId || "session";
const markerCwd = marker.cwd;
const cwd = markerCwd && existsSync(markerCwd) ? markerCwd : process.cwd();
const scope = marker.scope;
if (!transcriptPath) {
  const baseJson = markerPath.endsWith(".json.inflight") ? markerPath.slice(0, -".inflight".length) : markerPath;
  try {
    renameSync(markerPath, `${baseJson}.corrupt`);
  } catch {
  }
  if (marker.trimmedOwned === true && baseJson.endsWith(".json")) {
    const txt = `${baseJson.slice(0, -".json".length)}.txt`;
    try {
      if (existsSync(txt)) renameSync(txt, `${txt}.corrupt`);
    } catch {
    }
  }
  process.exit(0);
}
const safeSession = String(sessionId).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80) || "session";
const model = process.env.GLIORA_DISTILL_MODEL || "claude-sonnet-4-6";
const launcher = resolveClaudeLauncher();
const envTimeout = Number(process.env.GLIORA_DISTILL_TIMEOUT_MS);
const TIMEOUT_MS = Number.isInteger(envTimeout) && envTimeout > 0 && envTimeout <= 2 ** 31 - 1 ? envTimeout : 5 * 60 * 1e3;
const MCP_SERVER = "gliora";
const STORE_TOOL = `mcp__${MCP_SERVER}__gliora_store`;
const server = glioraServer().replace(/\/+$/, "");
const mcpConfig = JSON.stringify({ mcpServers: { [MCP_SERVER]: { type: "http", url: `${server}/mcp`, headers: { Authorization: "Bearer ${GLIORA_API_KEY}", "X-Gliora-Writer": "distill" } } } });
const scopeInstruction = scope && scope !== "global" ? ` On every gliora_store call, set the "scope" parameter to the string ${JSON.stringify(scope)} so atoms are stored in the correct project scope.` : "";
const prompt = `Read the distilled Claude Code session transcript file at the path ${JSON.stringify(transcriptPath)} (session ${JSON.stringify(sessionId)}). Following your system instructions, extract durable knowledge atoms and call the gliora_store tool (${STORE_TOOL}) for each (deduplicate:true).` + scopeInstruction + ` If nothing is worth persisting, do nothing.`;
let result;
try {
  if (!launcher) throw new Error("no shell-free claude launcher on this platform");
  if (!server || !process.env.GLIORA_API_KEY) throw new Error("unconfigured");
  result = await runBoundedChild(launcher.command, [...launcher.args, "-p", prompt, "--append-system-prompt", DISTILL_SYSTEM_PROMPT, "--strict-mcp-config", "--mcp-config", mcpConfig, "--allowedTools", `Read,${STORE_TOOL}`, "--permission-mode", "acceptEdits", "--model", model, "--output-format", "stream-json", "--verbose"], { cwd, env: { ...process.env, GLIORA_DISTILL_CHILD: "1" }, maxBuffer: 64 * 1024 * 1024, timeout: TIMEOUT_MS });
} catch {
  result = { status: null, error: true };
}
const envelope = result && typeof result.stdout === "string" ? resultEnvelopeFromStream(result.stdout) : null;
let ok = false;
let unsaved = 0;
if (result && result.status === 0 && envelope && envelope.is_error === false) {
  let connected = false;
  const pending = /* @__PURE__ */ new Map();
  const lastFailed = /* @__PURE__ */ new Map();
  const lastLanded = /* @__PURE__ */ new Map();
  let issued = 0;
  for (const line of result.stdout.split("\n")) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event && event.type === "system" && event.subtype === "init" && Array.isArray(event.mcp_servers)) {
      connected = event.mcp_servers.some((s) => s && s.name === MCP_SERVER && s.status === "connected");
    } else if (event && (event.type === "assistant" || event.type === "user")) {
      const content = event.message && Array.isArray(event.message.content) ? event.message.content : [];
      for (const block of content) {
        if (!block || typeof block !== "object") continue;
        if (block.type === "tool_use" && block.name === STORE_TOOL) {
          const input = canonicalJson(block.input ?? null) ?? `unserializable:${block.id}`;
          pending.set(block.id, { input, seq: ++issued });
        } else if (block.type === "tool_result" && pending.has(block.tool_use_id)) {
          const { input, seq } = pending.get(block.tool_use_id);
          const latest = block.is_error === true ? lastFailed : lastLanded;
          latest.set(input, Math.max(latest.get(input) ?? 0, seq));
          pending.delete(block.tool_use_id);
        }
      }
    }
  }
  unsaved = pending.size + [...lastFailed].filter(([input, seq]) => !((lastLanded.get(input) ?? 0) > seq)).length;
  ok = connected && unsaved === 0;
}
let capture = "off";
if (distillCaptureEnabled() && result && typeof result.stdout === "string") {
  capture = captureDistillStream(safeSession, result.stdout) ? "kept" : "failed";
}
try {
  const logDir = join(homedir(), ".gliora", "distill-logs");
  mkdirSync(logDir, { recursive: true, mode: 448 });
  try {
    chmodSync(join(homedir(), ".gliora"), 448);
  } catch {
  }
  try {
    chmodSync(logDir, 448);
  } catch {
  }
  const logPath = join(logDir, `${safeSession}-headless.log`);
  const fd = openSync(logPath, "a", 384);
  try {
    chmodSync(logPath, 384);
  } catch {
  }
  const ts = (/* @__PURE__ */ new Date()).toISOString();
  writeSync(fd, `[${ts}] session=${safeSession} status=${result && result.status} ok=${ok} capture=${capture} unsaved=${unsaved}` + (result && result.leftovers ? ` leftovers=${result.leftovers}` : "") + "\n");
  if (!ok) {
    if (envelope) writeSync(fd, `  result: ${JSON.stringify(envelope).slice(0, 2e3)}
`);
    else if (result && result.stdout) writeSync(fd, `  stdout: ${String(result.stdout).slice(-2e3)}
`);
    if (result && result.stderr) writeSync(fd, `  stderr: ${String(result.stderr).slice(0, 1e3)}
`);
  }
} catch {
}
if (ok) {
  try {
    unlinkSync(markerPath);
  } catch {
  }
  if (marker.trimmedOwned) {
    try {
      unlinkSync(transcriptPath);
    } catch {
    }
  }
} else if (markerPath.endsWith(".json.inflight")) {
  try {
    renameSync(markerPath, markerPath.slice(0, -".inflight".length));
  } catch {
  }
}
process.exit(0);
