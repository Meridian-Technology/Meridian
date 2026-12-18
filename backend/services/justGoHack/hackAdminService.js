const mongoose = require('mongoose');
const getGlobalModels = require('../getGlobalModelService');
const { storeEventImage } = require('../justGoLive/liveAdminService');
const { getHackService } = require('./hackService');
const {
  EVENT_ID,
  TEAM_ID,
  parseHackEvent,
  parseStatus,
  parseAnnouncement,
  parseSchedule,
  parseAwards,
  parsePhase,
  PHASES,
  parseTeamCard,
  makeCode,
  makeTeamId,
  httpsUrl,
} = require('./hackDefinition');
const {
  VIDEO_TYPES,
  VIDEO_MAX_BYTES,
  isTeamVideoKey,
  createVideoUpload,
  publicObjectUrl,
  inspectVideo,
  deleteVideo,
} = require('./hackVideoStorage');

/**
 * Pivot admin's Hack page: set up a night, edit team cards, attach each
 * team's demo video, and review reports. Every change reaches the clip
 * within a couple of seconds (the public snapshot's cache is cleared here
 * for this process; other processes expire theirs).
 */

const CODE_ATTEMPTS = 8;
const MAX_TEAMS_LISTED = 500;

const invalid = (message, extra = {}) => ({ error: message, status: 400, code: 'INVALID_HACK_EVENT', ...extra });
const EVENT_NOT_FOUND = { error: 'No such event.', status: 404, code: 'HACK_EVENT_NOT_FOUND' };
const TEAM_NOT_FOUND = { error: 'No such team.', status: 404, code: 'HACK_TEAM_NOT_FOUND' };
const MEMBERS_CHANGED = {
  error: 'Someone joined or left this team from the clip while you were editing. Reload it and try again.',
  status: 409,
  code: 'HACK_TEAM_CHANGED',
};

function models(req) {
  return getGlobalModels(req, 'JustGoHackEvent', 'JustGoHackTeam', 'JustGoHackMember', 'JustGoHackVote', 'JustGoHackReport');
}

function changed(eventId) {
  getHackService().invalidate(eventId);
}

function isoOrNull(value) {
  return value ? new Date(value).toISOString() : null;
}

/** A team as the admin sees it: everything but members' device ids. */
function adminTeam(team, openReports = 0) {
  return {
    id: team.teamId,
    code: team.code,
    name: team.name,
    tagline: team.tagline || null,
    bio: team.bio || null,
    location: team.location || null,
    members: (team.members || []).map((member) => ({
      id: member.id,
      name: member.name,
      role: member.role || null,
      url: member.url || null,
      checkedIn: Boolean(member.deviceId),
    })),
    links: team.links || [],
    tools: team.tools || [],
    video: team.video ? {
      url: team.video.url,
      posterUrl: team.video.posterUrl || null,
      width: team.video.width ?? null,
      height: team.video.height ?? null,
      durationSec: team.video.durationSec ?? null,
      bytes: team.video.bytes ?? null,
    } : null,
    published: Boolean(team.published),
    order: team.order || 0,
    membersAt: isoOrNull(team.membersAt),
    votes: Math.max(0, team.votes || 0),
    source: team.source || 'admin',
    openReports,
    createdAt: team.createdAt,
    updatedAt: team.updatedAt,
  };
}

function summarize(event, counts = {}) {
  return {
    eventId: event.eventId,
    title: event.definition?.title || event.eventId,
    status: event.status,
    teams: counts.teams || 0,
    published: counts.published || 0,
    votes: counts.votes || 0,
    openReports: counts.openReports || 0,
    updatedAt: event.updatedAt,
  };
}

async function teamCounts(req, eventIds) {
  const { JustGoHackTeam, JustGoHackReport } = models(req);
  const [teams, reports] = await Promise.all([
    JustGoHackTeam.aggregate([
      { $match: { eventId: { $in: eventIds } } },
      {
        $group: {
          _id: '$eventId',
          teams: { $sum: 1 },
          published: { $sum: { $cond: ['$published', 1, 0] } },
          votes: { $sum: '$votes' },
        },
      },
    ]),
    JustGoHackReport.aggregate([
      { $match: { eventId: { $in: eventIds }, status: 'open' } },
      { $group: { _id: '$eventId', openReports: { $sum: 1 } } },
    ]),
  ]);
  const counts = new Map(eventIds.map((id) => [id, {}]));
  for (const row of teams) Object.assign(counts.get(row._id), row);
  for (const row of reports) Object.assign(counts.get(row._id), row);
  return counts;
}

async function listHackEvents(req) {
  const { JustGoHackEvent } = models(req);
  const events = await JustGoHackEvent.find({}).sort({ updatedAt: -1 }).limit(100).lean();
  const counts = await teamCounts(req, events.map((event) => event.eventId));
  return { data: { events: events.map((event) => summarize(event, counts.get(event.eventId))) } };
}

async function getHackEvent(req, eventId) {
  const { JustGoHackEvent, JustGoHackTeam, JustGoHackReport, JustGoHackVote } = models(req);
  const event = await JustGoHackEvent.findOne({ eventId }).lean();
  if (!event) return EVENT_NOT_FOUND;
  const [teams, reports, voters] = await Promise.all([
    JustGoHackTeam.find({ eventId }).sort({ order: 1, createdAt: 1 }).limit(MAX_TEAMS_LISTED).lean(),
    JustGoHackReport.find({ eventId, status: 'open' }).sort({ createdAt: -1 }).limit(200).lean(),
    JustGoHackVote.distinct('deviceId', { eventId }),
  ]);
  const names = new Map(teams.map((team) => [team.teamId, team.name]));
  const reportsByTeam = new Map();
  for (const report of reports) reportsByTeam.set(report.teamId, (reportsByTeam.get(report.teamId) || 0) + 1);
  return {
    data: {
      event: {
        eventId,
        status: event.status,
        definition: event.definition,
        announcement: event.announcement || null,
        schedule: event.schedule || [],
        awards: event.awards || [],
        createdAt: event.createdAt,
        updatedAt: event.updatedAt,
      },
      teams: teams.map((team) => adminTeam(team, reportsByTeam.get(team.teamId) || 0)),
      reports: reports.map((report) => ({
        id: String(report._id),
        teamId: report.teamId,
        teamName: names.get(report.teamId) || null,
        reason: report.reason,
        createdAt: report.createdAt,
      })),
      totals: {
        teams: teams.length,
        published: teams.filter((team) => team.published).length,
        votes: teams.reduce((sum, team) => sum + Math.max(0, team.votes || 0), 0),
        voters: voters.length,
        openReports: reports.length,
      },
    },
  };
}

/** This event's team ids (published or not). */
async function eventTeamIds(req, eventId) {
  const teams = await models(req).JustGoHackTeam.find({ eventId }).select('teamId').limit(MAX_TEAMS_LISTED).lean();
  return new Set(teams.map((team) => team.teamId));
}

/**
 * Creates or updates an event: `{event, status, announcement, schedule,
 * awards, create}`. `create: true` refuses an id that's taken, so a new
 * event can't overwrite another by accident. New events start as drafts.
 * Awards left out keep their stored value. The team on stage and award
 * winners that aren't teams of this event are dropped; ones that aren't
 * published stay stored but the snapshot leaves them out until they are.
 */
async function saveHackEvent(req, eventId, body = {}) {
  if (!EVENT_ID.test(eventId || '')) {
    return invalid('Event ids are lowercase letters, numbers and - (2 to 48, starting with a letter or number).');
  }
  const errors = [];
  const parsed = parseHackEvent(body.event);
  if (parsed.errors) errors.push(...parsed.errors);
  const status = body.status === undefined ? undefined : parseStatus(body.status);
  if (body.status !== undefined && !status) errors.push('status: draft, open or closed');
  const schedule = parseSchedule(body.schedule);
  if (schedule.errors) errors.push(...schedule.errors);
  const awards = body.awards === undefined ? null : parseAwards(body.awards);
  if (awards?.errors) errors.push(...awards.errors);

  const { JustGoHackEvent } = models(req);
  const existing = await JustGoHackEvent.findOne({ eventId }).lean();
  if (body.create && existing) return invalid('That event id is taken. Pick another, or open the existing event.');
  const announcement = parseAnnouncement(body.announcement, existing?.announcement || null);
  if (announcement.errors) errors.push(...announcement.errors);
  if (errors.length) return invalid('The event has problems.', { errors });

  const teamIds = existing ? await eventTeamIds(req, eventId) : new Set();
  const definition = { ...parsed.event };
  if (!teamIds.has(definition.onStageTeamId)) definition.onStageTeamId = null;
  const keptAwards = (awards ? awards.awards : existing?.awards || []).filter((award) => teamIds.has(award.teamId));

  await JustGoHackEvent.updateOne(
    { eventId },
    {
      $set: {
        definition,
        status: status || existing?.status || 'draft',
        announcement: announcement.announcement,
        schedule: schedule.schedule,
        awards: keptAwards,
      },
      $setOnInsert: { eventId },
    },
    { upsert: true },
  );
  changed(eventId);
  return getHackEvent(req, eventId);
}

/**
 * The live controls: `{phase, onStageTeamId}`, either or both. Changes only
 * those two, so flipping the phase mid-demo can't overwrite (or be held up
 * by) other edits to the event.
 */
async function setHackLive(req, eventId, body = {}) {
  if (!(await findEvent(req, eventId))) return EVENT_NOT_FOUND;
  const set = {};
  if (body.phase !== undefined) {
    const phase = parsePhase(body.phase);
    if (phase === undefined) return invalid(`The phase is one of ${PHASES.join(', ')}, or auto.`);
    set['definition.phase'] = phase;
  }
  if (body.onStageTeamId !== undefined) {
    const teamId = body.onStageTeamId || null;
    if (teamId && !(await findTeam(req, eventId, teamId))) return TEAM_NOT_FOUND;
    set['definition.onStageTeamId'] = teamId;
  }
  if (!Object.keys(set).length) return invalid('Send a phase or an onStageTeamId.');
  await models(req).JustGoHackEvent.updateOne({ eventId }, { $set: set });
  changed(eventId);
  return getHackEvent(req, eventId);
}

async function findEvent(req, eventId) {
  if (!EVENT_ID.test(eventId || '')) return null;
  return models(req).JustGoHackEvent.findOne({ eventId }).select('eventId').lean();
}

async function findTeam(req, eventId, teamId) {
  if (!TEAM_ID.test(teamId || '')) return null;
  return models(req).JustGoHackTeam.findOne({ eventId, teamId }).lean();
}

async function createHackTeam(req, eventId, body = {}) {
  if (!(await findEvent(req, eventId))) return EVENT_NOT_FOUND;
  const parsed = parseTeamCard(body);
  if (parsed.errors) return invalid('The team has problems.', { errors: parsed.errors });
  if (parsed.card.published) return invalid('Add a video before publishing.');
  const { JustGoHackTeam } = models(req);
  const last = await JustGoHackTeam.findOne({ eventId }).sort({ order: -1 }).select('order').lean();
  const teamId = makeTeamId();
  for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt += 1) {
    try {
      const team = await JustGoHackTeam.create({
        ...parsed.card,
        eventId,
        teamId,
        code: makeCode(),
        published: false,
        order: parsed.card.order ?? (last?.order ?? -1) + 1,
        source: 'admin',
      });
      changed(eventId);
      return { status: 201, data: { team: adminTeam(team.toObject()) } };
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
  }
  throw new Error('no free team code');
}

/**
 * Saves a card. A save that changes members must send the `membersAt` it
 * read: if someone joined or left from the clip since, it's refused rather
 * than dropping them. Members removed here are freed to join another team.
 */
async function updateHackTeam(req, eventId, teamId, body = {}) {
  const team = await findTeam(req, eventId, teamId);
  if (!team) return TEAM_NOT_FOUND;
  const editsMembers = body.members !== undefined;
  const membersAt = team.membersAt || null;
  if (editsMembers && (body.membersAt ?? null) !== isoOrNull(membersAt)) return MEMBERS_CHANGED;
  // Fields the body leaves out keep their stored values, so a publish toggle is just `{published}`.
  const parsed = parseTeamCard({
    name: team.name,
    tagline: team.tagline,
    bio: team.bio,
    location: team.location,
    links: team.links,
    tools: team.tools,
    ...body,
    members: editsMembers ? body.members : team.members,
  }, { existingMembers: team.members || [] });
  if (parsed.errors) return invalid('The team has problems.', { errors: parsed.errors });
  const published = parsed.card.published ?? team.published;
  if (published && !team.video?.url) return invalid('Add a video before publishing.');

  const { JustGoHackTeam, JustGoHackMember } = models(req);
  const set = { ...parsed.card, published };
  if (!editsMembers) delete set.members;
  else set.membersAt = new Date();
  const updated = await JustGoHackTeam.findOneAndUpdate(
    editsMembers ? { teamId, eventId, membersAt } : { teamId, eventId },
    { $set: set },
    { new: true },
  ).lean();
  if (!updated) return MEMBERS_CHANGED;
  if (editsMembers) {
    const kept = new Set(parsed.card.members.map((member) => member.id));
    const removed = (team.members || []).filter((member) => member.deviceId && !kept.has(member.id)).map((member) => member.id);
    if (removed.length) await JustGoHackMember.deleteMany({ teamId, memberId: { $in: removed } });
  }
  changed(eventId);
  return { data: { team: adminTeam(updated) } };
}

async function deleteHackTeam(req, eventId, teamId) {
  const team = await findTeam(req, eventId, teamId);
  if (!team) return TEAM_NOT_FOUND;
  const { JustGoHackTeam, JustGoHackMember, JustGoHackVote, JustGoHackReport } = models(req);
  await JustGoHackTeam.deleteOne({ teamId });
  await Promise.all([
    JustGoHackMember.deleteMany({ teamId }),
    JustGoHackVote.deleteMany({ teamId }),
    JustGoHackReport.updateMany({ teamId, status: 'open' }, { $set: { status: 'resolved', resolvedAt: new Date(), resolvedBy: 'team deleted' } }),
  ]);
  await deleteVideo(team.video?.key);
  changed(eventId);
  return { data: { deleted: teamId } };
}

/** `{teamIds}` in feed order. Teams left out keep their place after these. */
async function reorderHackTeams(req, eventId, body = {}) {
  if (!(await findEvent(req, eventId))) return EVENT_NOT_FOUND;
  const ids = Array.isArray(body.teamIds) ? body.teamIds : null;
  if (!ids || ids.length > MAX_TEAMS_LISTED || !ids.every((id) => TEAM_ID.test(id)) || new Set(ids).size !== ids.length) {
    return invalid('Send the team ids in order.');
  }
  const { JustGoHackTeam } = models(req);
  if (ids.length) {
    await JustGoHackTeam.bulkWrite(ids.map((teamId, order) => ({
      updateOne: { filter: { eventId, teamId }, update: { $set: { order } } },
    })));
  }
  const rest = await JustGoHackTeam.find({ eventId, teamId: { $nin: ids } }).sort({ order: 1, createdAt: 1 }).select('teamId').lean();
  if (rest.length) {
    await JustGoHackTeam.bulkWrite(rest.map((team, index) => ({
      updateOne: { filter: { teamId: team.teamId }, update: { $set: { order: ids.length + index } } },
    })));
  }
  changed(eventId);
  return getHackEvent(req, eventId);
}

/** Step 1 of a video: a presigned PUT the browser uploads to. */
async function createHackVideoUpload(req, eventId, teamId, body = {}) {
  if (!(await findTeam(req, eventId, teamId))) return TEAM_NOT_FOUND;
  const contentType = String(body.contentType || '').toLowerCase();
  if (!VIDEO_TYPES[contentType]) return invalid('Choose an MP4 or MOV video (H.264 or HEVC).');
  const bytes = Number(body.bytes);
  if (!Number.isFinite(bytes) || bytes <= 0) return invalid('That video is empty.');
  if (bytes > VIDEO_MAX_BYTES) return invalid('Videos must be 250 MB or smaller.');
  return { status: 201, data: { upload: await createVideoUpload({ eventId, teamId, contentType }) } };
}

function positiveInt(value, max) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 && number <= max ? number : undefined;
}

/**
 * Step 2: points the team at what arrived in S3, with the size, length and
 * poster the browser read. Anything too big or not a video is deleted.
 */
async function attachHackVideo(req, eventId, teamId, body = {}) {
  const team = await findTeam(req, eventId, teamId);
  if (!team) return TEAM_NOT_FOUND;
  const { key } = body;
  if (!isTeamVideoKey(key, eventId, teamId)) return invalid('That upload isn’t for this team.');
  const width = body.width == null ? null : positiveInt(body.width, 8192);
  const height = body.height == null ? null : positiveInt(body.height, 8192);
  const duration = Number(body.durationSec);
  const durationSec = body.durationSec == null ? null
    : Number.isFinite(duration) && duration > 0 && duration <= 3600 ? Math.round(duration * 10) / 10 : undefined;
  if (width === undefined || height === undefined || durationSec === undefined) {
    return invalid('The video’s size or length didn’t read right. Try another file.');
  }
  if (body.posterUrl && !httpsUrl(body.posterUrl)) return invalid('The poster must be an https:// image.');

  const object = await inspectVideo(key);
  if (!object) return invalid('The upload didn’t arrive. Try again.');
  if (object.bytes > VIDEO_MAX_BYTES || !VIDEO_TYPES[object.contentType]) {
    await deleteVideo(key);
    return invalid(object.bytes > VIDEO_MAX_BYTES ? 'Videos must be 250 MB or smaller.' : 'Choose an MP4 or MOV video.');
  }

  const video = {
    url: await publicObjectUrl(key),
    key,
    posterUrl: httpsUrl(body.posterUrl) || null,
    width,
    height,
    durationSec,
    bytes: object.bytes,
    contentType: object.contentType,
    uploadedAt: new Date(),
  };
  const { JustGoHackTeam } = models(req);
  const updated = await JustGoHackTeam.findOneAndUpdate({ teamId, eventId }, { $set: { video } }, { new: true }).lean();
  if (team.video?.key && team.video.key !== key) await deleteVideo(team.video.key);
  changed(eventId);
  return { data: { team: adminTeam(updated) } };
}

/** Takes a team's video down. A team without one can't stay published. */
async function removeHackVideo(req, eventId, teamId) {
  const team = await findTeam(req, eventId, teamId);
  if (!team) return TEAM_NOT_FOUND;
  const { JustGoHackTeam } = models(req);
  const updated = await JustGoHackTeam.findOneAndUpdate(
    { teamId, eventId },
    { $set: { video: null, published: false } },
    { new: true },
  ).lean();
  await deleteVideo(team.video?.key);
  changed(eventId);
  return { data: { team: adminTeam(updated) } };
}

/** Wordmark, cover and poster images: the live events' pipeline. */
async function uploadHackImage(req, eventId, file) {
  if (!(await findEvent(req, eventId))) return invalid('Save the event before adding images.');
  const stored = await storeEventImage(file, `justgo-hack/${eventId}/images`);
  if (stored.error) return invalid(stored.error);
  return { status: 201, data: { url: stored.url, cutout: stored.cutout } };
}

async function resolveHackReport(req, eventId, reportId) {
  if (!mongoose.Types.ObjectId.isValid(reportId || '')) return { error: 'No such report.', status: 404, code: 'HACK_REPORT_NOT_FOUND' };
  const { JustGoHackReport } = models(req);
  const result = await JustGoHackReport.updateOne(
    { _id: reportId, eventId },
    { $set: { status: 'resolved', resolvedAt: new Date(), resolvedBy: req.user?.globalUserId ? String(req.user.globalUserId) : null } },
  );
  if (!result.matchedCount) return { error: 'No such report.', status: 404, code: 'HACK_REPORT_NOT_FOUND' };
  return { data: { resolved: reportId } };
}

module.exports = {
  listHackEvents,
  getHackEvent,
  saveHackEvent,
  setHackLive,
  createHackTeam,
  updateHackTeam,
  deleteHackTeam,
  reorderHackTeams,
  createHackVideoUpload,
  attachHackVideo,
  removeHackVideo,
  uploadHackImage,
  resolveHackReport,
  adminTeam,
};
