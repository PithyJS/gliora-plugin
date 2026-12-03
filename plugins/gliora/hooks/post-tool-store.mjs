#!/usr/bin/env node
import { readStdin, isConfigured, isDistillChild, storeWalKey, storeSucceeded, retireStoreWalRecordAsInvalid, storeRejectedAsInvalid, storeRejectedForAliasConflict, storeDenied, completeStoreWalRecord, confirmStoreWalRecord, STORE_TOOLS } from "./lib.mjs";
const input = await readStdin();
if (isDistillChild()) process.exit(0);
if (!isConfigured()) process.exit(0);
if (input.tool_name && !STORE_TOOLS.includes(input.tool_name)) process.exit(0);
const toolInput = input.tool_input;
if (!toolInput || typeof toolInput !== "object" || Array.isArray(toolInput)) process.exit(0);
const key = storeWalKey(input.session_id, toolInput, input.tool_name);
const toolUseId = typeof input.tool_use_id === "string" ? input.tool_use_id : void 0;
if (key) {
  const outcome = input.tool_response !== void 0 ? input.tool_response : input.error;
  if (input.is_interrupt === true) {
  } else if (storeDenied(outcome)) {
    completeStoreWalRecord(key, { toolUseId, outcome: "denied" });
  } else if (storeSucceeded(outcome)) {
    completeStoreWalRecord(key, { toolUseId, outcome: "landed" });
  } else if (storeRejectedAsInvalid(outcome)) {
    retireStoreWalRecordAsInvalid(key, { toolUseId, aliasConflict: storeRejectedForAliasConflict(outcome) });
  } else {
    confirmStoreWalRecord(key, { toolUseId });
  }
}
process.exit(0);
