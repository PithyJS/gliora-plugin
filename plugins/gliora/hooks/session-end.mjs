#!/usr/bin/env node
import { rmSync, readFileSync } from "node:fs";
import { readStdin, callApiDetailed, getGitBranch, getScope, isConfigured, isDistillChild, spawnDistill, spawnHeadlessDistill, distillMode, enqueueWriteOutbox, retireWriteOutboxRecord, classifyOutboxFailure } from "./lib.mjs";
const input = await readStdin();
if (isDistillChild()) process.exit(0);
if (!isConfigured()) process.exit(0);
const branch = getGitBranch(input.cwd);
const scope = getScope(input.cwd);
const checkpointBody = { goal: "Auto-checkpoint — session ended", summary: "Auto-checkpoint — session ended", branch, scope };
const checkpointPrefilled = enqueueWriteOutbox({ kind: "checkpoint", payload: checkpointBody, cwd: input.cwd, sessionId: input.session_id });
const distillArgs = { transcriptPath: input.transcript_path, sessionId: input.session_id, cwd: input.cwd };
if (distillMode() === "headless") {
  await spawnHeadlessDistill(distillArgs);
} else {
  await spawnDistill(distillArgs);
}
const checkpointResult = await callApiDetailed("POST", "/api/checkpoint", checkpointBody, { retries: 0, timeout: 1e4 });
if (checkpointResult.ok) {
  if (checkpointPrefilled && checkpointPrefilled.recordPath) {
    try {
      rmSync(checkpointPrefilled.recordPath, { force: true });
    } catch {
    }
  }
} else {
  if (checkpointPrefilled && checkpointPrefilled.recordPath) {
    if (classifyOutboxFailure(checkpointResult.status) === "terminal") {
      let retired = false;
      try {
        const rec = JSON.parse(readFileSync(checkpointPrefilled.recordPath, "utf8"));
        retired = retireWriteOutboxRecord(checkpointPrefilled.recordPath, "unreplayable", rec) === true;
      } catch {
      }
      process.stderr.write(retired ? "[gliora] final checkpoint was REJECTED and will NOT be retried (saved as .unreplayable in ~/.gliora/write-outbox/). The usual cause is a wrong, revoked or tenant-less API key — see docs/runbook.md.\n" : "[gliora] final checkpoint was REJECTED and could not be quarantined — it is still pending in ~/.gliora/write-outbox/ and will be retried; see docs/runbook.md.\n");
    } else {
      process.stderr.write("[gliora] final checkpoint POST failed — queued for replay in ~/.gliora/write-outbox/\n");
    }
  }
}
process.exit(0);
