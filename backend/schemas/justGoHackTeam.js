const mongoose = require('mongoose');

/**
 * A team at a Just Go Hack night: its card, its demo video and its vote
 * count. Teams that check in from the clip start unpublished with only a
 * name and their members; organizers fill in the card and the video in
 * Pivot admin and publish it. Every team has a 4-character join code.
 *
 * A member who checked in from the clip carries their device id. It never
 * leaves the server; `justgo_hack_members` holds the one-team-per-device lock.
 */
const member = new mongoose.Schema({
  id: { type: String, required: true },
  name: { type: String, required: true, trim: true, maxlength: 32 },
  role: { type: String, default: null, trim: true, maxlength: 32 },
  url: { type: String, default: null, trim: true, maxlength: 2048 },
  deviceId: { type: String, default: null },
}, { _id: false });

const video = new mongoose.Schema({
  url: { type: String, required: true },
  key: { type: String, default: null },
  posterUrl: { type: String, default: null },
  width: { type: Number, default: null },
  height: { type: Number, default: null },
  durationSec: { type: Number, default: null },
  bytes: { type: Number, default: null },
  contentType: { type: String, default: null },
  uploadedAt: { type: Date, default: Date.now },
}, { _id: false });

const schema = new mongoose.Schema({
  eventId: { type: String, required: true, trim: true },
  teamId: { type: String, required: true, unique: true },
  code: { type: String, required: true },
  name: { type: String, required: true, trim: true, maxlength: 40 },
  tagline: { type: String, default: null, maxlength: 90 },
  bio: { type: String, default: null, maxlength: 600 },
  location: { type: String, default: null, maxlength: 60 },
  members: { type: [member], default: [] },
  /** When the member list last changed: an admin save with an older one is refused. */
  membersAt: { type: Date, default: null },
  links: { type: [mongoose.Schema.Types.Mixed], default: [] },
  tools: { type: [String], default: [] },
  video: { type: video, default: null },
  published: { type: Boolean, default: false },
  order: { type: Number, default: 0 },
  votes: { type: Number, default: 0 },
  /** `clip`: checked in from the clip. `admin`: made in Pivot admin. */
  source: { type: String, enum: ['clip', 'admin'], default: 'admin' },
}, { timestamps: true, minimize: false });

schema.index({ eventId: 1, code: 1 }, { unique: true });
schema.index({ eventId: 1, order: 1 });

module.exports = schema;
