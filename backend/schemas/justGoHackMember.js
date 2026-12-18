const mongoose = require('mongoose');

/**
 * Which team a device is on at a Just Go Hack night: at most one, enforced
 * by the unique index. The member's name lives on the team's card.
 */
const schema = new mongoose.Schema({
  eventId: { type: String, required: true },
  deviceId: { type: String, required: true },
  teamId: { type: String, required: true },
  /** The member entry on the team's card. */
  memberId: { type: String, required: true },
}, { timestamps: true });

schema.index({ eventId: 1, deviceId: 1 }, { unique: true });
schema.index({ teamId: 1 });

module.exports = schema;
