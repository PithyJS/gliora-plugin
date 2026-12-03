#!/usr/bin/env node
import { readStdin, isConfigured, isDistillChild, enqueueWriteOutbox, storeWalKey, STORE_TOOLS } from "./lib.mjs";
const input = await readStdin();
if (isDistillChild()) process.exit(0);
if (!isConfigured()) process.exit(0);
if (input.tool_name && !STORE_TOOLS.includes(input.tool_name)) process.exit(0);
const toolInput = input.tool_input;
if (!toolInput || typeof toolInput !== "object" || Array.isArray(toolInput)) process.exit(0);
const key = storeWalKey(input.session_id, toolInput, input.tool_name);
if (key) {
  enqueueWriteOutbox({ kind: "store", payload: toolInput, cwd: input.cwd, sessionId: input.session_id, correlationId: key, confirmed: false, toolName: input.tool_name, toolUseId: typeof input.tool_use_id === "string" ? input.tool_use_id : void 0 });
}
process.exit(0);
