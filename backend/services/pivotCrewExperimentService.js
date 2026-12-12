/**
 * Crew-level experiments: every member of a crew gets the same variant.
 *
 * A person can be in several crews, so the phone can't hold one "current"
 * crew group for PostHog to bucket by. The server evaluates each flag with
 * the crew as a PostHog group (type `crew`, key = crew id) instead. PostHog
 * buckets by the group key, so the variant is the same whoever asks.
 *
 * Only flags named `justgo-crew-…` are evaluated, and the flag must aggregate
 * by the `crew` group in PostHog. A flag that is missing, off, or failing to
 * evaluate is left out of the answer, and the app falls back to control.
 */
const { getJustGoPostHogClient } = require('./justGoPostHogServer');
const { requireActiveCrewMembership } = require('./pivotCrewJudgementService');

const CREW_GROUP_TYPE = 'crew';
const CREW_FLAG_KEY = /^justgo-crew-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_FLAG_KEYS = 10;
/** Long enough to spare PostHog a request per screen, short enough to follow a rollout change. */
const RESULT_TTL_MS = 5 * 60 * 1000;
/** Crew group properties are refreshed at most this often. */
const GROUP_IDENTIFY_TTL_MS = 24 * 60 * 60 * 1000;

const resultCache = new Map();
const identifiedCrews = new Map();

/** `keys` from the query string: comma-separated `justgo-crew-…` flag keys. */
function parseCrewFlagKeys(raw) {
  const keys = [...new Set(String(raw || '').split(',').map((key) => key.trim()).filter(Boolean))];
  if (keys.length === 0) {
    return { error: 'Name at least one crew experiment.', status: 400, code: 'VALIDATION_ERROR' };
  }
  if (keys.length > MAX_FLAG_KEYS) {
    return { error: `Ask for at most ${MAX_FLAG_KEYS} crew experiments.`, status: 400, code: 'VALIDATION_ERROR' };
  }
  const invalid = keys.find((key) => !CREW_FLAG_KEY.test(key));
  if (invalid) {
    return { error: 'Crew experiment keys start with justgo-crew-.', status: 400, code: 'VALIDATION_ERROR' };
  }
  return { keys };
}

function identifyCrewGroup(client, { crewKey, tenantKey, distinctId, now }) {
  const identifiedAt = identifiedCrews.get(crewKey);
  if (identifiedAt && now - identifiedAt < GROUP_IDENTIFY_TTL_MS) return;
  identifiedCrews.set(crewKey, now);
  // The city only. Crew names are written by members, so they stay out.
  client.groupIdentify({
    groupType: CREW_GROUP_TYPE,
    groupKey: crewKey,
    properties: { tenant_key: tenantKey },
    distinctId,
  });
}

async function evaluateCrewFlag(client, key, { crewKey, tenantKey, distinctId, now }) {
  const cacheKey = `${crewKey}:${key}`;
  const cached = resultCache.get(cacheKey);
  if (cached && cached.expiresAt > now) return cached.value;

  const result = await client.getFeatureFlagResult(key, distinctId, {
    groups: { [CREW_GROUP_TYPE]: crewKey },
    groupProperties: { [CREW_GROUP_TYPE]: { tenant_key: tenantKey } },
    // The exposure PostHog's experiment counts; once per crew per TTL is enough,
    // because a crew-aggregated experiment counts crews, not people.
    sendFeatureFlagEvents: true,
  });
  const variant = typeof result?.variant === 'string' && result.variant ? result.variant : null;
  const value = variant ? { variant, payload: result.payload ?? null } : null;
  resultCache.set(cacheKey, { value, expiresAt: now + RESULT_TTL_MS });
  return value;
}

/**
 * The variants of the named crew experiments for one crew the caller belongs to:
 * `{ experiments: { [key]: { variant, payload } } }`, leaving out any key
 * without a variant.
 */
async function getPivotCrewExperiments(req, { crewId, keys }, deps = {}) {
  const requireMembership = deps.requireMembership || requireActiveCrewMembership;
  const client = deps.client !== undefined ? deps.client : getJustGoPostHogClient();
  const now = deps.now ? deps.now() : Date.now();

  const parsed = parseCrewFlagKeys(keys);
  if (parsed.error) return parsed;

  const access = await requireMembership(req, crewId);
  if (access.error) return access;

  const experiments = {};
  // The app identifies people by global account; without one the exposure
  // couldn't be tied to the person, so stay on control.
  const distinctId = req.user?.globalUserId ? String(req.user.globalUserId) : null;
  if (!client || !distinctId) return { data: { experiments } };

  const context = {
    crewKey: String(access.crewObjectId || crewId),
    tenantKey: access.tenantKey,
    distinctId,
    now,
  };
  try {
    identifyCrewGroup(client, context);
  } catch (error) {
    console.error('[pivotCrewExperiments] crew group identify failed', error.message);
  }
  await Promise.all(parsed.keys.map(async (key) => {
    try {
      const value = await evaluateCrewFlag(client, key, context);
      if (value) experiments[key] = value;
    } catch (error) {
      console.error(`[pivotCrewExperiments] ${key} failed for crew ${context.crewKey}`, error.message);
    }
  }));
  return { data: { experiments } };
}

/** Tests only. */
function resetPivotCrewExperimentCache() {
  resultCache.clear();
  identifiedCrews.clear();
}

module.exports = {
  CREW_GROUP_TYPE,
  getPivotCrewExperiments,
  parseCrewFlagKeys,
  resetPivotCrewExperimentCache,
};
