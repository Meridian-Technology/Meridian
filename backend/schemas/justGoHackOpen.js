const mongoose = require('mongoose');

const KEEP_SECONDS = 90 * 24 * 60 * 60;

/**
 * One phone on one demo night, so a new open can be told from the clip's
 * polling (`services/justGoHack/hackDemoOpens`). Dropped 90 days after the
 * phone was last seen.
 */
const schema = new mongoose.Schema({
  eventId: { type: String, required: true },
  deviceId: { type: String, required: true },
  opens: { type: Number, default: 0 },
  seenAt: { type: Date, required: true },
});

schema.index({ eventId: 1, deviceId: 1 }, { unique: true });
schema.index({ seenAt: 1 }, { expireAfterSeconds: KEEP_SECONDS });

module.exports = schema;
