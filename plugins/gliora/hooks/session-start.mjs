#!/usr/bin/env node
import { readStdin, callApi, getScope, wrapBrief, outputContext, isDistillChild, isConfigured, missingConfig, wrapUnconfiguredWarning, sweepDistillQueue, distillMode, sweepWriteOutbox, pruneDistillStreams } from "./lib.mjs";
const input = await readStdin();
if (isDistillChild()) process.exit(0);
if (distillMode() === "headless" && isConfigured()) {
  sweepDistillQueue(input.cwd);
}
if (isConfigured()) {
  sweepWriteOutbox(input.cwd);
}
pruneDistillStreams();
if (input.source !== "startup" && input.source !== "compact") {
  process.exit(0);
}
const missing = missingConfig();
if (missing.length) {
  if (input.source === "startup") outputContext("SessionStart", wrapUnconfiguredWarning(missing));
} else {
  const query = new URLSearchParams({ token_budget: "1500", scope: getScope(input.cwd) });
  const result = await callApi("GET", `/api/brief?${query}`);
  if (result && result.brief) {
    outputContext("SessionStart", wrapBrief(result.brief));
  }
}
