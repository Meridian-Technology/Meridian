const getGlobalModels = require('../getGlobalModelService');
const { createAddressLimiter } = require('../justGoLive/liveHub');
const { pushToPlatformAdmins } = require('../meridianOpsNotifyService');

/**
 * Pushes to platform admins when someone opens a demo night.
 *
 * The clip polls the snapshot every 15 seconds while it's on screen and stops
 * in the background, so a phone that hasn't asked for `GAP_MS` and asks again
 * is a new open. The last time each phone was seen lives in Mongo, where the
 * unique index lets one dyno claim an open. Best effort: a failure is logged
 * and never reaches the clip.
 */

/** Quiet for this long, then back: a new open. */
const GAP_MS = 10 * 60 * 1000;
/** A phone that keeps polling is written down this often. */
const TOUCH_MS = 60 * 1000;
const MAX_TRACKED = 5000;

const DEFAULT_LIMITS = Object.freeze({
  /** Phones written down from one address a minute. */
  touchesPerAddress: 60,
  /** Pushes a minute from one process: device ids are the caller's to make up. */
  pushesPerMinute: 10,
});

function buildDemoOpenPush(pushToken, { eventId, title, opens }) {
  return {
    to: pushToken,
    sound: 'default',
    title: 'someone opened the demo',
    body: `${title || eventId} · ${opens > 1 ? `open #${opens} on this phone` : 'first time on this phone'}`,
    data: { pushType: 'justgo_hack_demo_open', eventId },
    priority: 'high',
    channelId: 'default',
  };
}

function createDemoOpenNotifier({ now = Date.now, push = pushToPlatformAdmins, limits: limitOverrides = {} } = {}) {
  const limits = { ...DEFAULT_LIMITS, ...limitOverrides };
  const allowTouch = createAddressLimiter(limits.touchesPerAddress, now);
  const allowPush = createAddressLimiter(limits.pushesPerMinute, now);
  /** `eventId:deviceId` → when this process last wrote it down. */
  const touched = new Map();

  /** The phone's open count when this is a new open, else 0. */
  async function claimOpen(req, eventId, deviceId, at) {
    const { JustGoHackOpen } = getGlobalModels(req, 'JustGoHackOpen');
    try {
      // Matches a phone that's been quiet, inserts one that's new. One seen
      // recently matches neither, and the insert hits the unique index.
      const open = await JustGoHackOpen.findOneAndUpdate(
        { eventId, deviceId, seenAt: { $lte: new Date(at - GAP_MS) } },
        { $set: { seenAt: new Date(at) }, $inc: { opens: 1 } },
        { upsert: true, new: true },
      ).lean();
      return open.opens;
    } catch (error) {
      if (error?.code !== 11000) throw error;
      await JustGoHackOpen.updateOne({ eventId, deviceId }, { $max: { seenAt: new Date(at) } });
      return 0;
    }
  }

  /** Resolves to whether admins were pushed. Never rejects. */
  return async function demoSeen(req, { eventId, title, deviceId, address }) {
    const key = `${eventId}:${deviceId}`;
    const at = now();
    try {
      if (at - (touched.get(key) ?? -Infinity) < TOUCH_MS) return false;
      // Over the limit isn't lost: the phone's next poll tries again.
      if (!allowTouch(address || 'unknown')) return false;
      if (touched.size >= MAX_TRACKED) touched.clear();
      touched.set(key, at);
      const opens = await claimOpen(req, eventId, deviceId, at);
      if (!opens) return false;
      if (!allowPush('all')) {
        console.warn('[hack] demo open push skipped: too many this minute', { eventId });
        return false;
      }
      const result = await push(req, (pushToken) => buildDemoOpenPush(pushToken, { eventId, title, opens }));
      console.log('[hack] demo opened', { eventId, opens, sent: result?.sent || 0, reason: result?.reason });
      return Boolean(result?.pushed);
    } catch (error) {
      console.warn('[hack] demo open push failed', { eventId, name: error?.name, message: error?.message });
      return false;
    }
  };
}

module.exports = { GAP_MS, TOUCH_MS, buildDemoOpenPush, createDemoOpenNotifier };
