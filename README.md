# Gliora plugin for Claude Code

The Claude Code client for [Gliora](https://gliora.dev), a hosted knowledge base for coding agents.
It adds prompt-time retrieval, session briefs, checkpoints, session distillation and a retry queue
for failed stores, and connects the Gliora MCP server.

This repository is a read-only copy, published automatically. The plugin needs a Gliora account
and API key; on its own it does nothing.

## Requirements

- Claude Code.
- Node.js 18 or later on your `PATH`. Every hook runs `node`, and the standalone Claude Code
  installer does not include it. Without it the MCP tools still connect, but retrieval,
  briefs and checkpoints never run.

## Install

```sh
claude plugin marketplace add PithyJS/gliora-plugin
claude plugin install gliora@gliora --scope project
```

Then set `GLIORA_API_KEY` in your shell profile. The setup page in your Gliora dashboard
walks through the remaining steps and checks each one.

## Updates

Claude Code does not auto-update plugins from a third-party marketplace unless you turn it on,
so fixes reach you only when you update:

```sh
claude plugin marketplace update gliora
claude plugin update gliora@gliora --scope project   # from the project's checkout
```

To update automatically, set `"autoUpdate": true` on the marketplace in your settings:

```json
"extraKnownMarketplaces": {
  "gliora": { "source": { "source": "github", "repo": "PithyJS/gliora-plugin" }, "autoUpdate": true }
}
```

## Moving from the hooks bundle

If you installed the downloaded hooks bundle before, remove its Gliora entries from the `hooks`
block in `.claude/settings.json` once the plugin is installed: the commands that run
`.claude/hooks/` scripts `kb-search.mjs`, `session-start.mjs`, `session-end.mjs`,
`pre-compact.mjs`, `pre-tool-store.mjs` and `post-tool-store.mjs`. Keep your own hooks and
every other setting. Otherwise both copies run, and each session end saves two checkpoints.

## Moving from another `gliora` marketplace

This marketplace is named `gliora`, so the plugin keeps the id `gliora@gliora`. Claude Code holds
one source per marketplace name, so replace another `gliora` source like this:

1. `claude plugin marketplace remove gliora`. Without `--scope` this removes it from every
   settings scope, and can uninstall the plugin from every project that installed it from there.
2. `claude plugin marketplace add PithyJS/gliora-plugin`.
3. In each project that used Gliora: point any `extraKnownMarketplaces.gliora` entry in its
   `.claude/settings.json` at `PithyJS/gliora-plugin`, then run
   `claude plugin install gliora@gliora --scope project` from that checkout.

## License

MIT, see [LICENSE](LICENSE).
