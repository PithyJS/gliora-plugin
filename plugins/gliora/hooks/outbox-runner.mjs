#!/usr/bin/env node
import { readFileSync, rmSync, existsSync, writeSync } from "node:fs";
import { basename } from "node:path";
import { callApiDetailed, classifyOutboxFailure, writeOutboxRequestFor, retireWriteOutboxRecord, releaseWriteOutboxClaim, deferWriteOutboxClaim, probeAliasHolder, readAliasReceipt, writeAliasReceipt, recordIntentAt, replayTargetMatchesRecord, hookSanitizeAlias, hookStoreScope } from "./lib.mjs";
const REQUEST_TIMEOUT_MS = 15e3;
const REQUEST_RETRIES = 1;
const recordPath = process.argv[2];
if (!recordPath) process.exit(0);
function log(line) {
  try {
    writeSync(1, `[${(/* @__PURE__ */ new Date()).toISOString()}] ${line}
`);
  } catch {
  }
}
const label = basename(recordPath);
if (!existsSync(recordPath)) {
  log(`record=${label} outcome=missing`);
  process.exit(0);
}
let record;
try {
  record = JSON.parse(readFileSync(recordPath, "utf8"));
} catch {
  releaseWriteOutboxClaim(recordPath);
  log(`record=${label} outcome=unparseable`);
  process.exit(0);
}
const request = writeOutboxRequestFor(record);
const requestRetries = record && record.kind === "checkpoint" ? 0 : REQUEST_RETRIES;
if (!request) {
  retireWriteOutboxRecord(recordPath, "corrupt", record);
  log(`record=${label} kind=${String(record && record.kind)} outcome=corrupt`);
  process.exit(0);
}
if (!replayTargetMatchesRecord(record)) {
  deferWriteOutboxClaim(recordPath, record, { reason: "server_mismatch" });
  log(`record=${label} kind=${record.kind} outcome=deferred_server_mismatch`);
  process.exit(0);
}
const alias = record.kind === "store" && record.payload ? hookSanitizeAlias(record.payload.alias) : "";
let storeScope = record.kind === "store" ? hookStoreScope(record.payload) : null;
let observedHolder;
let observedRevision;
let observedUpdatedAt;
if (alias) {
  const probe = await probeAliasHolder(alias, recordIntentAt(record), storeScope, { payload: record.payload, receiptFor: (scope) => readAliasReceipt(scope, alias) });
  storeScope = probe.storeScope;
  const check = probe.verdict;
  observedHolder = probe.holderId;
  observedRevision = probe.holderRevision;
  observedUpdatedAt = probe.holderUpdatedAt;
  if (check === "other_scope") {
    try {
      const rec = JSON.parse(readFileSync(recordPath, "utf8"));
      rec.lastDeferReason = "alias_held_in_other_scope";
      retireWriteOutboxRecord(recordPath, "unreplayable", rec);
    } catch {
      retireWriteOutboxRecord(recordPath, "unreplayable", record);
    }
    log(`record=${label} kind=store outcome=alias_other_scope`);
    process.exit(0);
  }
  if (check === "newer") {
    if (retireWriteOutboxRecord(recordPath, "superseded", record, { unlessIntentMoved: true }) === "intent_moved") {
      log(`record=${label} kind=store outcome=released_intent_moved`);
      process.exit(0);
    }
    log(`record=${label} kind=store outcome=superseded`);
    process.exit(0);
  }
  if (check === "probe_rejected") {
    try {
      const rec = JSON.parse(readFileSync(recordPath, "utf8"));
      rec.lastDeferReason = "probe_rejected";
      retireWriteOutboxRecord(recordPath, "unreplayable", rec);
    } catch {
      retireWriteOutboxRecord(recordPath, "unreplayable", record);
    }
    log(`record=${label} kind=store outcome=probe_rejected`);
    process.exit(0);
  }
  if (check === "unreachable") {
    deferWriteOutboxClaim(recordPath, record, { countDeferral: false, reason: "probe_unreachable" });
    log(`record=${label} kind=store outcome=deferred_probe_unreachable`);
    process.exit(0);
  }
  if (check === "stale_contract") {
    deferWriteOutboxClaim(recordPath, record, { reason: "server_stale_contract" });
    log(`record=${label} kind=store outcome=deferred_stale_contract`);
    process.exit(0);
  }
  if (check === "unknown") {
    deferWriteOutboxClaim(recordPath, record, { reason: "alias_ambiguous" });
    log(`record=${label} kind=store outcome=deferred_freshness_unknown`);
    process.exit(0);
  }
}
const body = alias && observedHolder !== void 0 ? { ...request.body, expected_alias_holder: observedHolder, ...typeof observedHolder === "string" && typeof observedRevision === "string" ? { expected_alias_revision: observedRevision, ...typeof observedUpdatedAt === "string" ? { expected_alias_updated_at: observedUpdatedAt } : {} } : {} } : request.body;
const res = await callApiDetailed(request.method, request.path, body, { timeout: REQUEST_TIMEOUT_MS, retries: requestRetries });
if (!res.ok && res.status === 409 && record.kind === "store" && body !== request.body) {
  deferWriteOutboxClaim(recordPath, record, { reason: "alias_holder_changed" });
  log(`record=${label} kind=store status=409 outcome=deferred_alias_holder_changed`);
  process.exit(0);
}
if (res.ok) {
  const skipped = res.body && res.body.skipped_duplicate === true;
  const payload = record.payload || {};
  const originalSourceType = payload.source_type || "conversation";
  const originalDedup = typeof payload.deduplicate === "boolean" ? payload.deduplicate : originalSourceType === "conversation";
  const wantedForce = record.kind === "store" && !originalDedup;
  const noOpReStore = res.body && res.body.unchanged === true;
  if (skipped && wantedForce && !noOpReStore) {
    retireWriteOutboxRecord(recordPath, "unreplayable", record);
    log(`record=${label} kind=store status=${res.status} outcome=skipped_duplicate_forced`);
    process.exit(0);
  }
  if (alias && !skipped && res.body && res.body.atom && typeof res.body.atom.id === "string") {
    const landed = typeof res.body.atom.scope_id === "string" ? res.body.atom.scope_id : storeScope;
    writeAliasReceipt(landed, alias, { atomId: res.body.atom.id, intentAt: recordIntentAt(record), revision: typeof res.body.atom.revision === "string" ? res.body.atom.revision : void 0, updatedAt: typeof res.body.atom.updated_at === "string" ? res.body.atom.updated_at : void 0 });
  }
  try {
    rmSync(recordPath, { force: true });
  } catch {
  }
  log(`record=${label} kind=${record.kind} status=${res.status} outcome=replayed`);
  process.exit(0);
}
const verdict = classifyOutboxFailure(res.status);
if (verdict === "terminal") {
  retireWriteOutboxRecord(recordPath, "unreplayable", record);
  log(`record=${label} kind=${record.kind} status=${res.status} outcome=unreplayable`);
  process.exit(0);
}
releaseWriteOutboxClaim(recordPath);
log(`record=${label} kind=${record.kind} status=${res.status} reason=${res.reason} outcome=deferred attempts=${record.attempts || 0}`);
process.exit(0);
