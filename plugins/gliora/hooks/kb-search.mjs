#!/usr/bin/env node
import { readStdin, callApi, isDistillChild, isConfigured, adaptiveSearchTimeout, recordServerWarm, recordServerFailure, isThinPrompt, outputContext } from "./lib.mjs";
const input = await readStdin();
if (isDistillChild()) process.exit(0);
if (!isConfigured()) process.exit(0);
const prompt = input.prompt;
if (!prompt || typeof prompt !== "string" || prompt.length < 5) process.exit(0);
if (isThinPrompt(prompt)) process.exit(0);
const q = encodeURIComponent(prompt.slice(0, 200));
const data = await callApi("GET", `/api/query?q=${q}&limit=3&resolution=index_line&for_injection=1`, null, { timeout: adaptiveSearchTimeout(), retries: 0 });
if (data !== null) recordServerWarm();
else recordServerFailure();
const stripCtrl = (v) => String(v ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ");
const correlation = data && typeof data.correlation_id === "string" && /^[A-Za-z0-9_-]+$/.test(data.correlation_id) ? stripCtrl(data.correlation_id) : "";
const openTag = correlation ? `<gliora-kb-context correlation="${correlation}">` : "<gliora-kb-context>";
let rows = [];
if (data?.results?.length) {
  try {
    const LOW_CONFIDENCE = /* @__PURE__ */ new Set(["speculative", "outdated"]);
    rows = data.results.filter((r) => r && !LOW_CONFIDENCE.has(r.confidence));
  } catch {
    rows = data.results;
  }
}
if (rows.length === 0) {
  if (correlation) outputContext("UserPromptSubmit", `${openTag}
</gliora-kb-context>
`);
  else process.exit(0);
} else {
  const lines = rows.map((r) => {
    const conf = r && typeof r.confidence === "string" && r.confidence !== "verified" ? ` (${stripCtrl(r.confidence)})` : "";
    return `- [${stripCtrl(r.alias || r.id)}]${conf} ${stripCtrl(r.display)}`;
  }).join("\n");
  outputContext("UserPromptSubmit", `${openTag}
Relevant knowledge atoms:
${lines}
</gliora-kb-context>
`);
}
