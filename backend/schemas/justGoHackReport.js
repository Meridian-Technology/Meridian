const mongoose = require('mongoose');

/** A device's report about a team, for organizers to review in Pivot admin. */
const schema = new mongoose.Schema({
  eventId: { type: String, required: true },
  teamId: { type: String, required: true },
  deviceId: { type: String, required: true },
  reason: { type: String, required: true, maxlength: 280 },
  status: { type: String, enum: ['open', 'resolved'], default: 'open' },
  resolvedAt: { type: Date, default: null },
  resolvedBy: { type: String, default: null },
}, { timestamps: true });

schema.index({ eventId: 1, status: 1, createdAt: -1 });
schema.index({ eventId: 1, deviceId: 1, createdAt: -1 });

module.exports = schema;
