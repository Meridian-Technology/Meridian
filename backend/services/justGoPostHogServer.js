/**
 * The server's PostHog client, for Just Go experiments that must be assigned
 * here rather than on the phone (crew-level flags). It only evaluates flags
 * and identifies crew groups; analytics events still come from the app.
 *
 * Env (per environment, matching the app's project):
 *   JUSTGO_POSTHOG_PROJECT_KEY  the project API key (phc_…), as in the app
 *   JUSTGO_POSTHOG_HOST         optional, defaults to the US cloud
 * Without a key the client is null and every caller falls back to control.
 */
const { PostHog } = require('posthog-node');

const DEFAULT_HOST = 'https://us.i.posthog.com';

let client = null;
let clientConfig = null;

function getJustGoPostHogClient(env = process.env) {
  const key = typeof env.JUSTGO_POSTHOG_PROJECT_KEY === 'string'
    ? env.JUSTGO_POSTHOG_PROJECT_KEY.trim()
    : '';
  if (!key) return null;
  const host = (typeof env.JUSTGO_POSTHOG_HOST === 'string' && env.JUSTGO_POSTHOG_HOST.trim())
    || DEFAULT_HOST;
  const config = `${key}@${host}`;
  if (client && clientConfig === config) return client;
  client = new PostHog(key, {
    host,
    flushAt: 20,
    flushInterval: 10000,
    // A slow flag request must not hold up the crew screen; callers fall back.
    featureFlagsRequestTimeoutMs: 1500,
  });
  clientConfig = config;
  return client;
}

/** Sends queued exposures and group updates; call on graceful shutdown. */
async function shutdownJustGoPostHogClient() {
  if (!client) return;
  const closing = client;
  client = null;
  clientConfig = null;
  await closing.shutdown();
}

module.exports = { getJustGoPostHogClient, shutdownJustGoPostHogClient };
