const mongoose = require('mongoose');

/**
 * A Just Go Hack night: the organizer's definition (checked by
 * `services/justGoHack/hackDefinition`), whether the clip can see it
 * (`status`), the pinned announcement and the schedule. Teams, votes and
 * reports live in their own collections.
 */
const schema = new mongoose.Schema({
  eventId: { type: String, required: true, trim: true, unique: true },
  status: { type: String, enum: ['draft', 'open', 'closed'], default: 'draft' },
  definition: { type: mongoose.Schema.Types.Mixed, required: true },
  /** `{id, text, tone, url, updatedAt}` or null. */
  announcement: { type: mongoose.Schema.Types.Mixed, default: null },
  /** `[{id, at, title, detail}]`, in time order. */
  schedule: { type: [mongoose.Schema.Types.Mixed], default: [] },
}, { timestamps: true, minimize: false });

module.exports = schema;
