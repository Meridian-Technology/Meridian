const getGlobalModels = require('../getGlobalModelService');
const { createAddressLimiter } = require('../justGoLive/liveHub');
const { createDemoOpenNotifier } = require('./hackDemoOpens');
const { isProfane: defaultIsProfane } = require('../profanityFilterService');
const {
  EVENT_ID,
  DEVICE_ID,
  LIMITS,
  checkName,
  normalizeCode,
  makeCode,
  makeTeamId,
  newMemberId,
  str,
} = require('./hackDefinition');

/**
 * Just Go Hack for the clip (`docs/just-go-hack.md`): the event snapshot,
 * votes, team check-in by code, and reports. Plain HTTP, any number of dynos:
 * every write is a single atomic Mongo update, and the one-team-per-device
 * and one-vote-per-team rules are unique indexes.
 *
 * What every phone shares (the event and its published teams) is cached for
 * a couple of seconds per process, so a room polling the snapshot costs
 * Mongo a few reads a second, not one per phone.
 */

const DEFAULT_LIMITS = Object.freeze({
  /** Writes from one address a minute. Generous: a venue's Wi-Fi is one address. */
  writesPerAddress: 600,
  /** Vote toggles from one device a minute. */
  votesPerDevice: 60,
  /** Check-ins, joins and leaves from one device a minute. */
  teamWritesPerDevice: 12,
  /** Reports from one device a minute, and from one address. */
  reportsPerDevice: 5,
  reportsPerAddress: 30,
  /** Teams in one event, published or not. */
  maxTeams: 300,
});

/** Shared snapshots kept in memory at most, across events (unknown ids included). */
const MAX_CACHED_EVENTS = 200;
const CODE_ATTEMPTS = 8;

const fail = (status, code, message) => ({ status, code, error: message });
const NOT_FOUND = fail(404, 'HACK_NOT_FOUND', 'we couldn’t find this event.');
const NO_DEVICE = fail(400, 'DEVICE_REQUIRED', 'open this in the just go clip to do that.');
const BUSY = fail(429, 'RATE_LIMITED', 'easy there. try again in a minute.');

function models(req) {
  return getGlobalModels(req, 'JustGoHackEvent', 'JustGoHackTeam', 'JustGoHackMember', 'JustGoHackVote', 'JustGoHackReport');
}

function isDuplicate(error) {
  return error?.code === 11000;
}

/** A device id from the header, or '' when it's missing or malformed. */
function deviceFrom(value) {
  return typeof value === 'string' && DEVICE_ID.test(value) ? value : '';
}

/** A published team as the clip sees it: never its code or members' devices. */
function publicTeam(team) {
  return {
    id: team.teamId,
    name: team.name,
    tagline: team.tagline || null,
    bio: team.bio || null,
    location: team.location || null,
    members: (team.members || []).map((member) => ({
      name: member.name,
      role: member.role || null,
      url: member.url || null,
    })),
    links: (team.links || []).map((link) => ({ label: link.label, url: link.url })),
    tools: [...(team.tools || [])],
    video: {
      url: team.video.url,
      posterUrl: team.video.posterUrl || null,
      width: team.video.width ?? null,
      height: team.video.height ?? null,
      durationSec: team.video.durationSec ?? null,
    },
    votes: Math.max(0, team.votes || 0),
  };
}

/** `you.team`: the device's own team, published or not. */
function yourTeam(team) {
  if (!team) return null;
  return {
    id: team.teamId,
    name: team.name,
    code: team.code,
    published: Boolean(team.published),
    memberCount: (team.members || []).length,
  };
}

/**
 * The snapshot's `event`. Events saved before the night arc have no
 * `phase`, `onStageTeamId` or `intro`; they read as null. The team on
 * stage must be one the clip can see.
 */
function publicEvent(eventId, definition, publishedIds) {
  const onStage = definition.onStageTeamId;
  return {
    id: eventId,
    ...definition,
    phase: definition.phase || null,
    onStageTeamId: onStage && publishedIds.has(onStage) ? onStage : null,
    intro: definition.intro || null,
  };
}

/** `awards` for the clip: published teams only, by place. */
function publicAwards(awards, publishedIds) {
  return (Array.isArray(awards) ? awards : [])
    .filter((award) => publishedIds.has(award.teamId))
    .map((award) => ({ teamId: award.teamId, place: award.place, title: award.title || null }))
    .sort((a, b) => a.place - b.place);
}

function createHackService({
  now = Date.now,
  isProfane = defaultIsProfane,
  cacheMs = 2000,
  /** Called, not awaited, when a phone reads a demo night. Must not reject. */
  onDemoSeen = null,
  limits: limitOverrides = {},
} = {}) {
  const limits = { ...DEFAULT_LIMITS, ...limitOverrides };
  const allowWrite = createAddressLimiter(limits.writesPerAddress, now);
  const allowVote = createAddressLimiter(limits.votesPerDevice, now);
  const allowTeamWrite = createAddressLimiter(limits.teamWritesPerDevice, now);
  const allowReport = createAddressLimiter(limits.reportsPerDevice, now);
  const allowReportAddress = createAddressLimiter(limits.reportsPerAddress, now);
  /** eventId → {at, promise}: the shared part of the snapshot, or null for no event. */
  const shared = new Map();

  function invalidate(eventId) {
    if (eventId === undefined) shared.clear();
    else shared.delete(eventId);
  }

  async function readShared(req, eventId) {
    const { JustGoHackEvent, JustGoHackTeam } = models(req);
    const event = await JustGoHackEvent.findOne({ eventId, status: 'open' }).lean();
    if (!event) return null;
    const teams = await JustGoHackTeam.find({ eventId, published: true, 'video.url': { $type: 'string' } })
      .sort({ order: 1, createdAt: 1 })
      .lean();
    const publishedIds = new Set(teams.map((team) => team.teamId));
    return {
      event: publicEvent(eventId, event.definition, publishedIds),
      announcement: event.announcement || null,
      schedule: event.schedule || [],
      awards: publicAwards(event.awards, publishedIds),
      teams: teams.map(publicTeam),
    };
  }

  /** The event and its published teams, or null when the clip can't see it. */
  function loadShared(req, eventId) {
    if (!EVENT_ID.test(eventId || '')) return Promise.resolve(null);
    const cached = shared.get(eventId);
    if (cached && now() - cached.at < cacheMs) return cached.promise;
    if (shared.size >= MAX_CACHED_EVENTS) shared.clear();
    const promise = readShared(req, eventId);
    shared.set(eventId, { at: now(), promise });
    // A failed read isn't kept.
    promise.catch(() => {
      if (shared.get(eventId)?.promise === promise) shared.delete(eventId);
    });
    return promise;
  }

  async function votedIds(req, eventId, deviceId, publishedIds) {
    const { JustGoHackVote } = models(req);
    const votes = await JustGoHackVote.find({ eventId, deviceId }).select('teamId').lean();
    return votes.map((vote) => vote.teamId).filter((teamId) => publishedIds.has(teamId));
  }

  async function deviceTeam(req, eventId, deviceId) {
    const { JustGoHackMember, JustGoHackTeam } = models(req);
    const lock = await JustGoHackMember.findOne({ eventId, deviceId }).lean();
    if (!lock) return null;
    return JustGoHackTeam.findOne({ teamId: lock.teamId, eventId }).lean();
  }

  async function snapshot(req, eventId, { deviceId: rawDevice, address } = {}) {
    const view = await loadShared(req, eventId);
    if (!view) return NOT_FOUND;
    const deviceId = deviceFrom(rawDevice);
    if (deviceId && view.event.demo) onDemoSeen?.(req, { eventId, title: view.event.title, deviceId, address });
    let you = { votedTeamIds: [], team: null };
    if (deviceId) {
      const publishedIds = new Set(view.teams.map((team) => team.id));
      const [votedTeamIds, team] = await Promise.all([
        votedIds(req, eventId, deviceId, publishedIds),
        deviceTeam(req, eventId, deviceId),
      ]);
      you = { votedTeamIds, team: yourTeam(team) };
    }
    return {
      status: 200,
      data: { serverTime: new Date(now()).toISOString(), ...view, you },
    };
  }

  /** Shared checks for every write: a device, under the limits, an open event. */
  async function writable(req, eventId, deviceId, address, limiter) {
    const view = await loadShared(req, eventId);
    if (!view) return { result: NOT_FOUND };
    if (!deviceId) return { result: NO_DEVICE };
    if (!allowWrite(address || 'unknown') || (limiter && !limiter(deviceId))) return { result: BUSY };
    return { view };
  }

  async function vote(req, eventId, body = {}, { deviceId: rawDevice, address } = {}) {
    const deviceId = deviceFrom(rawDevice);
    const { view, result } = await writable(req, eventId, deviceId, address, allowVote);
    if (result) return result;
    const { event } = view;
    if (!event.features?.vote || !event.voting?.open) {
      return fail(409, 'VOTING_CLOSED', 'voting’s closed.');
    }
    const teamId = typeof body.teamId === 'string' ? body.teamId : '';
    if (typeof body.on !== 'boolean') return fail(400, 'INVALID_REQUEST', 'that vote didn’t make sense. try again.');
    const { JustGoHackTeam, JustGoHackVote } = models(req);
    const team = teamId
      ? await JustGoHackTeam.findOne({ eventId, teamId, published: true, 'video.url': { $type: 'string' } }).select('teamId votes').lean()
      : null;
    if (!team) return fail(404, 'TEAM_NOT_FOUND', 'that team isn’t here anymore.');

    let votes = team.votes || 0;
    if (body.on) {
      let added = false;
      try {
        const upserted = await JustGoHackVote.updateOne(
          { eventId, teamId, deviceId },
          { $setOnInsert: { eventId, teamId, deviceId } },
          { upsert: true },
        );
        added = upserted.upsertedCount === 1;
      } catch (error) {
        // Two taps at once: the unique index lets one of them in.
        if (!isDuplicate(error)) throw error;
      }
      if (added) {
        const updated = await JustGoHackTeam.findOneAndUpdate({ teamId }, { $inc: { votes: 1 } }, { new: true }).select('votes').lean();
        votes = updated?.votes ?? votes + 1;
      }
    } else {
      const removed = await JustGoHackVote.deleteOne({ eventId, teamId, deviceId });
      if (removed.deletedCount) {
        const updated = await JustGoHackTeam.findOneAndUpdate({ teamId }, { $inc: { votes: -1 } }, { new: true }).select('votes').lean();
        votes = updated?.votes ?? votes - 1;
      }
    }
    const publishedIds = new Set(view.teams.map((each) => each.id));
    publishedIds.add(teamId);
    return {
      status: 200,
      data: { teamId, votes: Math.max(0, votes), votedTeamIds: await votedIds(req, eventId, deviceId, publishedIds) },
    };
  }

  function checkInOpen(event) {
    return event.features?.checkIn !== false;
  }

  /** The device's team now, as `{team}`. */
  async function currentTeam(req, eventId, deviceId) {
    return { status: 200, data: { team: yourTeam(await deviceTeam(req, eventId, deviceId)) } };
  }

  async function createTeam(req, eventId, body = {}, { deviceId: rawDevice, address } = {}) {
    const deviceId = deviceFrom(rawDevice);
    const { view, result } = await writable(req, eventId, deviceId, address, allowTeamWrite);
    if (result) return result;
    if (!checkInOpen(view.event)) return fail(409, 'CHECK_IN_CLOSED', 'team check-in is closed.');
    const teamName = checkName(body.name, LIMITS.teamName, isProfane);
    if (!teamName.ok) return fail(400, 'INVALID_NAME', teamName.message);
    const memberName = checkName(body.memberName, LIMITS.memberName, isProfane);
    if (!memberName.ok) return fail(400, 'INVALID_NAME', memberName.message);

    const { JustGoHackTeam, JustGoHackMember } = models(req);
    if (await JustGoHackMember.exists({ eventId, deviceId })) {
      return fail(409, 'ALREADY_ON_TEAM', 'you’re already on a team. leave it first.');
    }
    if (await JustGoHackTeam.countDocuments({ eventId }) >= limits.maxTeams) {
      return fail(409, 'TOO_MANY_TEAMS', 'this event is full up on teams. find an organizer.');
    }

    const teamId = makeTeamId();
    const memberId = newMemberId();
    try {
      await JustGoHackMember.create({ eventId, deviceId, teamId, memberId });
    } catch (error) {
      if (isDuplicate(error)) return fail(409, 'ALREADY_ON_TEAM', 'you’re already on a team. leave it first.');
      throw error;
    }

    const last = await JustGoHackTeam.findOne({ eventId }).sort({ order: -1 }).select('order').lean();
    for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt += 1) {
      try {
        const team = await JustGoHackTeam.create({
          eventId,
          teamId,
          code: makeCode(),
          name: teamName.name,
          members: [{ id: memberId, name: memberName.name, deviceId }],
          membersAt: new Date(now()),
          published: false,
          order: (last?.order ?? -1) + 1,
          source: 'clip',
        });
        return { status: 201, data: { team: yourTeam(team.toObject()) } };
      } catch (error) {
        if (!isDuplicate(error)) {
          await JustGoHackMember.deleteOne({ eventId, deviceId, teamId });
          throw error;
        }
      }
    }
    await JustGoHackMember.deleteOne({ eventId, deviceId, teamId });
    throw new Error('no free team code');
  }

  async function joinTeam(req, eventId, body = {}, { deviceId: rawDevice, address } = {}) {
    const deviceId = deviceFrom(rawDevice);
    const { view, result } = await writable(req, eventId, deviceId, address, allowTeamWrite);
    if (result) return result;
    if (!checkInOpen(view.event)) return fail(409, 'CHECK_IN_CLOSED', 'team check-in is closed.');
    const code = normalizeCode(body.code);
    if (!code) return fail(404, 'BAD_CODE', 'that code doesn’t match a team. check it and try again.');
    const memberName = checkName(body.memberName, LIMITS.memberName, isProfane);
    if (!memberName.ok) return fail(400, 'INVALID_NAME', memberName.message);

    const { JustGoHackTeam, JustGoHackMember } = models(req);
    const team = await JustGoHackTeam.findOne({ eventId, code }).select('teamId').lean();
    if (!team) return fail(404, 'BAD_CODE', 'that code doesn’t match a team. check it and try again.');

    const memberId = newMemberId();
    try {
      await JustGoHackMember.create({ eventId, deviceId, teamId: team.teamId, memberId });
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      const lock = await JustGoHackMember.findOne({ eventId, deviceId }).lean();
      // Joining the team you're on is a no-op, so a retried request is safe.
      if (lock?.teamId === team.teamId) return currentTeam(req, eventId, deviceId);
      return fail(409, 'ALREADY_ON_TEAM', 'you’re already on a team. leave it first.');
    }

    const joined = await JustGoHackTeam.findOneAndUpdate(
      { teamId: team.teamId, [`members.${LIMITS.members - 1}`]: { $exists: false } },
      { $push: { members: { id: memberId, name: memberName.name, deviceId } }, $set: { membersAt: new Date(now()) } },
      { new: true },
    ).lean();
    if (!joined) {
      await JustGoHackMember.deleteOne({ eventId, deviceId, memberId });
      const stillThere = await JustGoHackTeam.exists({ teamId: team.teamId });
      return stillThere
        ? fail(409, 'TEAM_FULL', `that team’s full (${LIMITS.members} max).`)
        : fail(404, 'BAD_CODE', 'that code doesn’t match a team. check it and try again.');
    }
    invalidate(eventId);
    return { status: 200, data: { team: yourTeam(joined) } };
  }

  async function leaveTeam(req, eventId, _body = {}, { deviceId: rawDevice, address } = {}) {
    const deviceId = deviceFrom(rawDevice);
    const { result } = await writable(req, eventId, deviceId, address, allowTeamWrite);
    if (result) return result;
    const { JustGoHackTeam, JustGoHackMember } = models(req);
    const lock = await JustGoHackMember.findOneAndDelete({ eventId, deviceId }).lean();
    if (!lock) return { status: 200, data: { team: null } };
    await JustGoHackTeam.updateOne(
      { teamId: lock.teamId },
      { $pull: { members: { id: lock.memberId } }, $set: { membersAt: new Date(now()) } },
    );
    // A team the clip made and nobody's working on goes; anything an organizer published or gave a video stays.
    await JustGoHackTeam.deleteOne({ teamId: lock.teamId, source: 'clip', published: false, video: null, members: { $size: 0 } });
    invalidate(eventId);
    return { status: 200, data: { team: null } };
  }

  async function report(req, eventId, body = {}, { deviceId: rawDevice, address } = {}) {
    const deviceId = deviceFrom(rawDevice);
    const { result } = await writable(req, eventId, deviceId, address, allowReport);
    if (result) return result;
    if (!allowReportAddress(address || 'unknown')) return BUSY;
    const teamId = typeof body.teamId === 'string' ? body.teamId : '';
    const reason = str(body.reason, LIMITS.reason);
    if (!reason) return fail(400, 'INVALID_REQUEST', 'tell us what’s wrong first.');
    const { JustGoHackTeam, JustGoHackReport } = models(req);
    if (!teamId || !(await JustGoHackTeam.exists({ eventId, teamId }))) {
      return fail(404, 'TEAM_NOT_FOUND', 'that team isn’t here anymore.');
    }
    // One open report per device per team: a second one updates the reason.
    await JustGoHackReport.updateOne(
      { eventId, teamId, deviceId, status: 'open' },
      { $set: { reason } },
      { upsert: true },
    );
    return { status: 201, data: { ok: true } };
  }

  return { snapshot, vote, createTeam, joinTeam, leaveTeam, report, invalidate };
}

let defaultService = null;

function getHackService() {
  if (!defaultService) defaultService = createHackService({ onDemoSeen: createDemoOpenNotifier() });
  return defaultService;
}

module.exports = {
  createHackService,
  getHackService,
  publicTeam,
  publicAwards,
  yourTeam,
  HACK_LIMITS: DEFAULT_LIMITS,
};
