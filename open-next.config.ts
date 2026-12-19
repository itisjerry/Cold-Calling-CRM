// Cloudflare Workers build settings (OpenNext). The app is login-gated and renders per request; the read-only static-assets cache covers the few prerendered pages.
import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import staticAssetsIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache";

export default defineCloudflareConfig({ incrementalCache: staticAssetsIncrementalCache });
