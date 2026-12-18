const mongoose = require('mongoose');

/** One device's vote for one team. The team keeps the running count. */
const schema = new mongoose.Schema({
  eventId: { type: String, required: true },
  teamId: { type: String, required: true },
  deviceId: { type: String, required: true },
}, { timestamps: true });

schema.index({ eventId: 1, deviceId: 1, teamId: 1 }, { unique: true });
schema.index({ teamId: 1 });

module.exports = schema;
