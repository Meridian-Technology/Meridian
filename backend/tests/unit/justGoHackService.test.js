const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

jest.mock('../../aws-config', () => ({
  getSignedUrlPromise: jest.fn(),
  headObject: jest.fn(),
  deleteObject: jest.fn(),
}));
const s3 = require('../../aws-config');

const getGlobalModels = require('../../services/getGlobalModelService');
const { createHackService } = require('../../services/justGoHack/hackService');
const admin = require('../../services/justGoHack/hackAdminService');
const { createJustGoHackRouter } = require('../../routes/justGoHackRoutes');

const EVENT = {
  title: 'Night Hack',
  host: 'Founders, Inc.',
  tagline: 'An evening to build. Then show us what works.',
  venue: 'Fort Mason, San Francisco',
  links: [{ label: 'luma', url: 'https://luma.com/nighthack' }],
};

const ADA = 'device-ada-0001';
const BEA = 'device-bea-0002';
const CY = 'device-cy-00003';
const DEE = 'device-dee-0004';
const EVE = 'device-eve-0005';

// The first query on a fresh in-memory Mongo also builds every global model's indexes.
jest.setTimeout(120000);

describe('Just Go Hack, on a real Mongo', () => {
  let server;
  let globalDb;
  let hack;
  const req = () => ({ globalDb, user: { globalUserId: 'admin-1' } });
  const as = (deviceId, address = '10.0.0.1') => ({ deviceId, address });

  const bucketBefore = process.env.AWS_S3_BUCKET_NAME;

  beforeAll(async () => {
    process.env.AWS_S3_BUCKET_NAME = 'bucket';
    server = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    globalDb = await mongoose.createConnection(server.getUri()).asPromise();
    // The rules lean on unique indexes; build them before the first write.
    const hackModels = getGlobalModels({ globalDb }, 'JustGoHackEvent', 'JustGoHackTeam', 'JustGoHackMember', 'JustGoHackVote', 'JustGoHackReport');
    await Promise.all(['JustGoHackEvent', 'JustGoHackTeam', 'JustGoHackMember', 'JustGoHackVote', 'JustGoHackReport'].map((name) => hackModels[name].init()));
  }, 60000);

  afterAll(async () => {
    if (bucketBefore === undefined) delete process.env.AWS_S3_BUCKET_NAME;
    else process.env.AWS_S3_BUCKET_NAME = bucketBefore;
    await globalDb?.close();
    await server?.stop();
  });

  beforeEach(async () => {
    await Promise.all(Object.values(globalDb.collections).map((collection) => collection.deleteMany({})));
    hack = createHackService({ cacheMs: 0, isProfane: (text) => /rude/.test(text) });
    s3.getSignedUrlPromise.mockImplementation(async (operation, params) => (
      `https://bucket.s3.us-east-2.amazonaws.com/${params.Key}?X-Amz-Signature=${operation}`
    ));
    s3.headObject.mockReturnValue({ promise: async () => ({ ContentLength: 42 * 1024 * 1024, ContentType: 'video/mp4' }) });
    s3.deleteObject.mockReturnValue({ promise: async () => ({}) });
  });

  async function openEvent(extra = {}) {
    const saved = await admin.saveHackEvent(req(), 'night-hack', { event: { ...EVENT, ...extra }, status: 'open', create: true });
    expect(saved.data.event.status).toBe('open');
    return saved;
  }

  /** An admin team with a video, published. */
  async function publishedTeam(name, extra = {}) {
    const { data } = await admin.createHackTeam(req(), 'night-hack', { name, ...extra });
    const teamId = data.team.id;
    const { data: upload } = await admin.createHackVideoUpload(req(), 'night-hack', teamId, { contentType: 'video/mp4', bytes: 1000 });
    await admin.attachHackVideo(req(), 'night-hack', teamId, {
      key: upload.upload.key, posterUrl: 'https://cdn.example/p.jpg', width: 1080, height: 1920, durationSec: 74.23,
    });
    const published = await admin.updateHackTeam(req(), 'night-hack', teamId, { published: true });
    expect(published.data.team.published).toBe(true);
    return published.data.team;
  }

  describe('snapshot', () => {
    it('404s drafts, closed and unknown events', async () => {
      await admin.saveHackEvent(req(), 'night-hack', { event: EVENT, create: true });
      expect(await hack.snapshot(req(), 'night-hack')).toMatchObject({ status: 404, code: 'HACK_NOT_FOUND' });
      await admin.saveHackEvent(req(), 'night-hack', { event: EVENT, status: 'closed' });
      expect(await hack.snapshot(req(), 'night-hack')).toMatchObject({ status: 404 });
      expect(await hack.snapshot(req(), 'nope')).toMatchObject({ status: 404 });
      expect(await hack.snapshot(req(), '../etc')).toMatchObject({ status: 404 });
    });

    it('shows only published teams with videos, and never codes or member devices', async () => {
      await openEvent();
      await admin.saveHackEvent(req(), 'night-hack', {
        event: EVENT,
        announcement: { text: 'pizza’s here' },
        schedule: [{ id: 'due', at: '2026-12-19T21:00:00-08:00', title: 'submissions due' }],
      });
      const owls = await publishedTeam('Night Owls', { tagline: 'we ship at night', tools: ['Swift'] });
      await admin.createHackTeam(req(), 'night-hack', { name: 'Unpublished Admin Team' });
      const checkIn = await hack.createTeam(req(), 'night-hack', { name: 'Secret Squad', memberName: 'Ada' }, as(ADA));
      expect(checkIn.status).toBe(201);
      // A published team someone joined from the clip still hides who's on it.
      const { teams } = (await admin.getHackEvent(req(), 'night-hack')).data;
      const owlsCode = teams.find((team) => team.id === owls.id).code;
      await hack.joinTeam(req(), 'night-hack', { code: owlsCode, memberName: 'Bea' }, as(BEA));

      const { status, data } = await hack.snapshot(req(), 'night-hack', { deviceId: ADA });
      expect(status).toBe(200);
      expect(Object.keys(data).sort()).toEqual(['announcement', 'awards', 'event', 'schedule', 'serverTime', 'teams', 'you']);
      expect(data.event).toMatchObject({
        id: 'night-hack',
        title: 'Night Hack',
        host: 'Founders, Inc.',
        startsAt: null,
        links: [{ label: 'luma', url: 'https://luma.com/nighthack' }],
        brand: { wordmarkUrl: null, coverUrl: null, colors: {} },
        features: { vote: true, schedule: true, checkIn: true, submit: true },
        voting: { open: true },
        submit: { mode: 'demo' },
        phase: null,
        onStageTeamId: null,
        intro: null,
      });
      expect(data.awards).toEqual([]);
      expect(data.announcement).toMatchObject({ text: 'pizza’s here', tone: 'info', url: null });
      expect(data.schedule).toEqual([{ id: 'due', at: '2026-12-20T05:00:00.000Z', title: 'submissions due', detail: null }]);
      expect(data.teams).toEqual([{
        id: owls.id,
        name: 'Night Owls',
        tagline: 'we ship at night',
        bio: null,
        location: null,
        members: [{ name: 'Bea', role: null, url: null }],
        links: [],
        tools: ['Swift'],
        video: {
          url: expect.stringMatching(/^https:\/\/bucket\.s3\.us-east-2\.amazonaws\.com\/justgo-hack\/night-hack\/videos\/t_[0-9a-f]+-[0-9a-f-]{36}\.mp4$/),
          posterUrl: 'https://cdn.example/p.jpg',
          width: 1080,
          height: 1920,
          durationSec: 74.2,
        },
        votes: 0,
      }]);
      const text = JSON.stringify(data.teams);
      expect(text).not.toMatch(/device-|code|Secret Squad|Unpublished/);
      expect(data.you).toEqual({
        votedTeamIds: [],
        team: { id: checkIn.data.team.id, name: 'Secret Squad', code: expect.stringMatching(/^[A-HJ-NP-Z2-9]{4}$/), published: false, memberCount: 1 },
      });
      // No device: still readable, nothing personal.
      expect((await hack.snapshot(req(), 'night-hack')).data.you).toEqual({ votedTeamIds: [], team: null });
    });
  });

  describe('the night arc', () => {
    const INTRO = {
      layout: 'backdrop',
      imageUrl: 'https://cdn.example/poster.png',
      imageEnd: 0.9,
      color: '#1A1714',
      presenter: { name: 'founders, inc.', label: '{name} presents' },
      title: 'night hack',
      facts: [{ label: 'when', value: 'tonight' }],
      cta: 'step in',
    };

    it('shows the phase, the intro, the team on stage and the awards, for published teams only', async () => {
      await openEvent();
      const owls = await publishedTeam('Night Owls');
      const larks = await publishedTeam('Larks');
      const hidden = (await admin.createHackTeam(req(), 'night-hack', { name: 'Hidden' })).data.team;

      const saved = await admin.saveHackEvent(req(), 'night-hack', {
        event: { ...EVENT, phase: 'demos', onStageTeamId: larks.id, intro: INTRO },
        awards: [
          { teamId: larks.id, place: 2, title: null },
          { teamId: owls.id, place: 1, title: 'first place' },
          { teamId: hidden.id, place: 3 },
          { teamId: 't_notours1', place: 4 },
        ],
      });
      // A team that isn't this event's is dropped on save; an unpublished one is kept.
      expect(saved.data.event.awards.map((award) => award.place)).toEqual([1, 2, 3]);
      expect(saved.data.event.definition).toMatchObject({ phase: 'demos', onStageTeamId: larks.id });

      const { data } = await hack.snapshot(req(), 'night-hack');
      expect(data.event).toMatchObject({
        phase: 'demos',
        onStageTeamId: larks.id,
        intro: {
          layout: 'backdrop',
          imageUrl: 'https://cdn.example/poster.png',
          imageEnd: 0.9,
          color: '#1A1714',
          align: 'left',
          presenter: { name: 'founders, inc.', label: '{name} presents', logoUrl: null },
          kicker: null,
          title: 'night hack',
          body: null,
          facts: [{ label: 'when', value: 'tonight' }],
          cta: 'step in',
          link: null,
        },
      });
      expect(data.awards).toEqual([
        { teamId: owls.id, place: 1, title: 'first place' },
        { teamId: larks.id, place: 2, title: null },
      ]);

      // Unpublishing the team on stage takes it off the stage and out of the awards.
      await admin.updateHackTeam(req(), 'night-hack', larks.id, { published: false });
      const after = (await hack.snapshot(req(), 'night-hack')).data;
      expect(after.event.onStageTeamId).toBeNull();
      expect(after.awards).toEqual([{ teamId: owls.id, place: 1, title: 'first place' }]);

      // Bad pieces are refused with reasons.
      expect(await admin.saveHackEvent(req(), 'night-hack', {
        event: { ...EVENT, phase: 'party', intro: { layout: 'carousel' } },
        awards: [{ teamId: owls.id, place: 1 }, { teamId: larks.id, place: 1 }],
      })).toMatchObject({
        status: 400,
        errors: expect.arrayContaining([expect.stringMatching(/^phase:/), expect.stringMatching(/^intro.layout/), 'awards[1]: place 1 is taken']),
      });
      // A save without awards keeps them.
      const kept = await admin.saveHackEvent(req(), 'night-hack', { event: { ...EVENT, onStageTeamId: 't_notours1' } });
      expect(kept.data.event.awards).toHaveLength(3);
      expect(kept.data.event.definition).toMatchObject({ phase: null, onStageTeamId: null, intro: null });
    });

    it('flips the phase and the team on stage without touching the rest', async () => {
      await openEvent({ intro: INTRO });
      const owls = await publishedTeam('Night Owls');
      await admin.saveHackEvent(req(), 'night-hack', { event: { ...EVENT, intro: INTRO }, awards: [{ teamId: owls.id, place: 1 }] });

      const live = await admin.setHackLive(req(), 'night-hack', { phase: 'demos', onStageTeamId: owls.id });
      expect(live.data.event.definition).toMatchObject({ title: 'Night Hack', phase: 'demos', onStageTeamId: owls.id, intro: { title: 'night hack' } });
      expect(live.data.event.awards).toEqual([{ teamId: owls.id, place: 1, title: null }]);
      expect((await hack.snapshot(req(), 'night-hack')).data.event).toMatchObject({ phase: 'demos', onStageTeamId: owls.id });

      // Either one alone.
      expect((await admin.setHackLive(req(), 'night-hack', { onStageTeamId: null })).data.event.definition)
        .toMatchObject({ phase: 'demos', onStageTeamId: null });
      expect((await admin.setHackLive(req(), 'night-hack', { phase: null })).data.event.definition.phase).toBeNull();

      expect(await admin.setHackLive(req(), 'night-hack', { phase: 'party' })).toMatchObject({ status: 400 });
      expect(await admin.setHackLive(req(), 'night-hack', { onStageTeamId: 't_notours1' })).toMatchObject({ status: 404, code: 'HACK_TEAM_NOT_FOUND' });
      expect(await admin.setHackLive(req(), 'night-hack', {})).toMatchObject({ status: 400 });
      expect(await admin.setHackLive(req(), 'nope', { phase: 'doors' })).toMatchObject({ status: 404, code: 'HACK_EVENT_NOT_FOUND' });
    });
  });

  describe('votes', () => {
    it('toggles one vote per device per team, idempotently', async () => {
      await openEvent();
      const team = await publishedTeam('Night Owls');
      const vote = (deviceId, on) => hack.vote(req(), 'night-hack', { teamId: team.id, on }, as(deviceId));

      expect((await vote(ADA, true)).data).toEqual({ teamId: team.id, votes: 1, votedTeamIds: [team.id] });
      expect((await vote(ADA, true)).data.votes).toBe(1);
      expect((await vote(BEA, true)).data.votes).toBe(2);
      expect((await vote(ADA, false)).data).toEqual({ teamId: team.id, votes: 1, votedTeamIds: [] });
      expect((await vote(ADA, false)).data.votes).toBe(1);
      const snap = await hack.snapshot(req(), 'night-hack', { deviceId: BEA });
      expect(snap.data.teams[0].votes).toBe(1);
      expect(snap.data.you.votedTeamIds).toEqual([team.id]);
    });

    it('refuses votes without a device, for unpublished teams, and once voting closes', async () => {
      await openEvent();
      const team = await publishedTeam('Night Owls');
      const hidden = (await admin.createHackTeam(req(), 'night-hack', { name: 'Hidden' })).data.team;
      expect(await hack.vote(req(), 'night-hack', { teamId: team.id, on: true }, as(''))).toMatchObject({ status: 400, code: 'DEVICE_REQUIRED' });
      expect(await hack.vote(req(), 'night-hack', { teamId: team.id }, as(ADA))).toMatchObject({ status: 400 });
      expect(await hack.vote(req(), 'night-hack', { teamId: hidden.id, on: true }, as(ADA))).toMatchObject({ status: 404, code: 'TEAM_NOT_FOUND' });
      await admin.saveHackEvent(req(), 'night-hack', { event: { ...EVENT, voting: { open: false } } });
      expect(await hack.vote(req(), 'night-hack', { teamId: team.id, on: true }, as(ADA))).toMatchObject({ status: 409, code: 'VOTING_CLOSED' });
    });

    it('rate-limits one device', async () => {
      await openEvent();
      const team = await publishedTeam('Night Owls');
      const limited = createHackService({ cacheMs: 0, limits: { votesPerDevice: 2 } });
      await limited.vote(req(), 'night-hack', { teamId: team.id, on: true }, as(ADA));
      await limited.vote(req(), 'night-hack', { teamId: team.id, on: false }, as(ADA));
      expect(await limited.vote(req(), 'night-hack', { teamId: team.id, on: true }, as(ADA))).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    });
  });

  describe('team codes', () => {
    it('checks a team in, joins by code case-insensitively, fills at four and leaves', async () => {
      await openEvent();
      const created = await hack.createTeam(req(), 'night-hack', { name: '  Night   Owls ', memberName: 'Ada' }, as(ADA));
      expect(created).toMatchObject({ status: 201, data: { team: { name: 'Night Owls', published: false, memberCount: 1 } } });
      const { code, id } = created.data.team;
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}$/);

      expect(await hack.createTeam(req(), 'night-hack', { name: 'Again', memberName: 'Ada' }, as(ADA))).toMatchObject({ status: 409, code: 'ALREADY_ON_TEAM' });
      expect(await hack.joinTeam(req(), 'night-hack', { code: 'ZZZZ', memberName: 'Bea' }, as(BEA))).toMatchObject({ status: 404, code: 'BAD_CODE' });
      expect(await hack.joinTeam(req(), 'night-hack', { code: 'nope', memberName: 'Bea' }, as(BEA))).toMatchObject({ status: 404, code: 'BAD_CODE' });

      const joined = await hack.joinTeam(req(), 'night-hack', { code: code.toLowerCase(), memberName: 'Bea' }, as(BEA));
      expect(joined.data.team).toMatchObject({ id, memberCount: 2 });
      // A retried join is a no-op.
      expect((await hack.joinTeam(req(), 'night-hack', { code, memberName: 'Bea' }, as(BEA))).data.team.memberCount).toBe(2);
      await hack.joinTeam(req(), 'night-hack', { code, memberName: 'Cy' }, as(CY));
      expect((await hack.joinTeam(req(), 'night-hack', { code, memberName: 'Dee' }, as(DEE))).data.team.memberCount).toBe(4);
      expect(await hack.joinTeam(req(), 'night-hack', { code, memberName: 'Eve' }, as(EVE))).toMatchObject({ status: 409, code: 'TEAM_FULL' });

      // Eve's failed join didn't leave her stuck on the team.
      const other = await hack.createTeam(req(), 'night-hack', { name: 'Eve Team', memberName: 'Eve' }, as(EVE));
      expect(other.status).toBe(201);
      expect(await hack.joinTeam(req(), 'night-hack', { code, memberName: 'Eve' }, as(EVE))).toMatchObject({ status: 409, code: 'ALREADY_ON_TEAM' });

      expect(await hack.leaveTeam(req(), 'night-hack', {}, as(DEE))).toEqual({ status: 200, data: { team: null } });
      expect((await hack.snapshot(req(), 'night-hack', { deviceId: DEE })).data.you.team).toBeNull();
      expect((await hack.joinTeam(req(), 'night-hack', { code, memberName: 'Eve2' }, as(EVE))).code).toBe('ALREADY_ON_TEAM');
      expect((await hack.snapshot(req(), 'night-hack', { deviceId: ADA })).data.you.team.memberCount).toBe(3);
      // Leaving twice is fine.
      expect(await hack.leaveTeam(req(), 'night-hack', {}, as(DEE))).toEqual({ status: 200, data: { team: null } });
    });

    it('deletes an empty clip team, but keeps one an organizer published', async () => {
      await openEvent();
      const solo = await hack.createTeam(req(), 'night-hack', { name: 'Solo', memberName: 'Ada' }, as(ADA));
      await hack.leaveTeam(req(), 'night-hack', {}, as(ADA));
      expect((await admin.getHackEvent(req(), 'night-hack')).data.teams.map((team) => team.id)).not.toContain(solo.data.team.id);

      const owls = await publishedTeam('Night Owls');
      const code = (await admin.getHackEvent(req(), 'night-hack')).data.teams.find((team) => team.id === owls.id).code;
      await hack.joinTeam(req(), 'night-hack', { code, memberName: 'Bea' }, as(BEA));
      await hack.leaveTeam(req(), 'night-hack', {}, as(BEA));
      const kept = (await admin.getHackEvent(req(), 'night-hack')).data.teams.find((team) => team.id === owls.id);
      expect(kept).toMatchObject({ published: true, members: [] });
    });

    it('refuses rude names, and check-in once it’s switched off', async () => {
      await openEvent();
      expect(await hack.createTeam(req(), 'night-hack', { name: 'rude team', memberName: 'Ada' }, as(ADA)))
        .toMatchObject({ status: 400, code: 'INVALID_NAME', error: 'keep it friendly. try another name.' });
      expect(await hack.createTeam(req(), 'night-hack', { name: 'Owls', memberName: '' }, as(ADA))).toMatchObject({ status: 400 });
      await admin.saveHackEvent(req(), 'night-hack', { event: { ...EVENT, features: { checkIn: false } } });
      expect(await hack.createTeam(req(), 'night-hack', { name: 'Owls', memberName: 'Ada' }, as(ADA))).toMatchObject({ status: 409, code: 'CHECK_IN_CLOSED' });
    });
  });

  describe('reports and admin', () => {
    it('stores one open report per device per team, and the admin resolves it', async () => {
      await openEvent();
      const team = await publishedTeam('Night Owls');
      expect(await hack.report(req(), 'night-hack', { teamId: team.id, reason: '' }, as(ADA))).toMatchObject({ status: 400 });
      expect(await hack.report(req(), 'night-hack', { teamId: 't_missing00', reason: 'spam' }, as(ADA))).toMatchObject({ status: 404 });
      expect(await hack.report(req(), 'night-hack', { teamId: team.id, reason: 'not their demo' }, as(ADA))).toEqual({ status: 201, data: { ok: true } });
      await hack.report(req(), 'night-hack', { teamId: team.id, reason: 'copied from last year' }, as(ADA));

      const { data } = await admin.getHackEvent(req(), 'night-hack');
      expect(data.reports).toEqual([{ id: expect.any(String), teamId: team.id, teamName: 'Night Owls', reason: 'copied from last year', createdAt: expect.any(Date) }]);
      expect(data.teams[0].openReports).toBe(1);
      expect(await admin.resolveHackReport(req(), 'night-hack', data.reports[0].id)).toEqual({ data: { resolved: data.reports[0].id } });
      expect((await admin.getHackEvent(req(), 'night-hack')).data.reports).toEqual([]);
      expect(await admin.resolveHackReport(req(), 'night-hack', 'nope')).toMatchObject({ status: 404 });
    });

    it('creates events once, refuses bad definitions with reasons, and lists them with counts', async () => {
      expect(await admin.saveHackEvent(req(), 'Night_Hack', { event: EVENT })).toMatchObject({ status: 400 });
      expect(await admin.saveHackEvent(req(), 'night-hack', { event: { title: '' }, status: 'live' })).toMatchObject({
        status: 400,
        errors: expect.arrayContaining(['title is required', 'status: draft, open or closed']),
      });
      const created = await admin.saveHackEvent(req(), 'night-hack', { event: EVENT, create: true });
      expect(created.data.event).toMatchObject({ eventId: 'night-hack', status: 'draft', announcement: null, schedule: [] });
      expect(await admin.saveHackEvent(req(), 'night-hack', { event: EVENT, create: true })).toMatchObject({ status: 400 });
      await admin.saveHackEvent(req(), 'night-hack', { event: EVENT, status: 'open' });
      await publishedTeam('Night Owls');
      expect((await admin.listHackEvents(req())).data.events).toEqual([expect.objectContaining({
        eventId: 'night-hack', title: 'Night Hack', status: 'open', teams: 1, published: 1, votes: 0, openReports: 0,
      })]);
    });

    it('won’t publish without a video, and won’t drop a member who joined while the card was open', async () => {
      await openEvent();
      const created = await hack.createTeam(req(), 'night-hack', { name: 'Owls', memberName: 'Ada' }, as(ADA));
      const teamId = created.data.team.id;
      expect(await admin.updateHackTeam(req(), 'night-hack', teamId, { published: true })).toMatchObject({ status: 400, error: 'Add a video before publishing.' });

      const loaded = (await admin.getHackEvent(req(), 'night-hack')).data.teams[0];
      expect(loaded).toMatchObject({ source: 'clip', published: false, members: [{ name: 'Ada', checkedIn: true }] });
      expect(JSON.stringify(loaded)).not.toMatch(/device-/);
      await hack.joinTeam(req(), 'night-hack', { code: created.data.team.code, memberName: 'Bea' }, as(BEA));
      const stale = await admin.updateHackTeam(req(), 'night-hack', teamId, {
        tagline: 'new', members: loaded.members, membersAt: loaded.membersAt,
      });
      expect(stale).toMatchObject({ status: 409, code: 'HACK_TEAM_CHANGED' });
      // Edits that leave members alone still go through.
      expect((await admin.updateHackTeam(req(), 'night-hack', teamId, { tagline: 'new' })).data.team).toMatchObject({ tagline: 'new', name: 'Owls' });

      // Removing a checked-in member frees their device.
      const fresh = (await admin.getHackEvent(req(), 'night-hack')).data.teams[0];
      const saved = await admin.updateHackTeam(req(), 'night-hack', teamId, {
        members: fresh.members.filter((member) => member.name !== 'Bea').map((member) => ({ ...member, role: 'captain' })),
        membersAt: fresh.membersAt,
      });
      expect(saved.data.team.members).toEqual([{ id: fresh.members[0].id, name: 'Ada', role: 'captain', url: null, checkedIn: true }]);
      expect((await hack.createTeam(req(), 'night-hack', { name: 'Bea’s', memberName: 'Bea' }, as(BEA))).status).toBe(201);
    });

    it('checks an uploaded video before a team points at it', async () => {
      await openEvent();
      const team = (await admin.createHackTeam(req(), 'night-hack', { name: 'Owls' })).data.team;
      expect(await admin.createHackVideoUpload(req(), 'night-hack', team.id, { contentType: 'video/webm', bytes: 10 })).toMatchObject({ status: 400 });
      expect(await admin.createHackVideoUpload(req(), 'night-hack', team.id, { contentType: 'video/mp4', bytes: 251 * 1024 * 1024 })).toMatchObject({ status: 400 });
      const { data } = await admin.createHackVideoUpload(req(), 'night-hack', team.id, { contentType: 'video/quicktime', bytes: 1000 });
      expect(data.upload).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'video/quicktime' }, maxBytes: 250 * 1024 * 1024 });
      expect(data.upload.key).toMatch(new RegExp(`^justgo-hack/night-hack/videos/${team.id}-[0-9a-f-]{36}\\.mov$`));
      expect(s3.getSignedUrlPromise).toHaveBeenCalledWith('putObject', expect.objectContaining({ Key: data.upload.key, ContentType: 'video/quicktime' }));

      // Another team's key, or a made-up one, is refused.
      expect(await admin.attachHackVideo(req(), 'night-hack', team.id, { key: 'justgo-hack/night-hack/videos/t_other-x.mp4' })).toMatchObject({ status: 400 });
      s3.headObject.mockReturnValueOnce({ promise: async () => ({ ContentLength: 300 * 1024 * 1024, ContentType: 'video/mp4' }) });
      expect(await admin.attachHackVideo(req(), 'night-hack', team.id, { key: data.upload.key })).toMatchObject({ status: 400, error: 'Videos must be 250 MB or smaller.' });
      expect(s3.deleteObject).toHaveBeenCalledWith(expect.objectContaining({ Key: data.upload.key }));
      s3.headObject.mockReturnValueOnce({ promise: async () => { throw Object.assign(new Error('nf'), { code: 'NotFound' }); } });
      expect(await admin.attachHackVideo(req(), 'night-hack', team.id, { key: data.upload.key })).toMatchObject({ status: 400, error: 'The upload didn’t arrive. Try again.' });

      const attached = await admin.attachHackVideo(req(), 'night-hack', team.id, { key: data.upload.key, width: 1080, height: 1920, durationSec: 12.34 });
      expect(attached.data.team.video).toEqual({
        url: `https://bucket.s3.us-east-2.amazonaws.com/${data.upload.key}`,
        posterUrl: null, width: 1080, height: 1920, durationSec: 12.3, bytes: 42 * 1024 * 1024,
      });
      await admin.updateHackTeam(req(), 'night-hack', team.id, { published: true });
      const removed = await admin.removeHackVideo(req(), 'night-hack', team.id);
      expect(removed.data.team).toMatchObject({ video: null, published: false });
    });

    it('reorders the feed and deletes a team with its votes', async () => {
      await openEvent();
      const a = await publishedTeam('A');
      const b = await publishedTeam('B');
      const c = await publishedTeam('C');
      await hack.vote(req(), 'night-hack', { teamId: b.id, on: true }, as(ADA));
      const reordered = await admin.reorderHackTeams(req(), 'night-hack', { teamIds: [c.id, a.id] });
      expect(reordered.data.teams.map((team) => team.name)).toEqual(['C', 'A', 'B']);
      expect((await hack.snapshot(req(), 'night-hack')).data.teams.map((team) => team.name)).toEqual(['C', 'A', 'B']);
      expect(await admin.reorderHackTeams(req(), 'night-hack', { teamIds: [a.id, a.id] })).toMatchObject({ status: 400 });

      expect(await admin.deleteHackTeam(req(), 'night-hack', b.id)).toEqual({ data: { deleted: b.id } });
      const snap = await hack.snapshot(req(), 'night-hack', { deviceId: ADA });
      expect(snap.data.teams.map((team) => team.name)).toEqual(['C', 'A']);
      expect(snap.data.you.votedTeamIds).toEqual([]);
    });
  });
});

describe('the public router', () => {
  function app(service) {
    const instance = express();
    instance.use(express.json());
    instance.use('/pivot/hack', createJustGoHackRouter(service, { disabled: false }));
    return instance;
  }

  it('passes the device header and address through, and keeps the response envelope', async () => {
    const service = {
      snapshot: jest.fn(async () => ({ status: 200, data: { ok: 1 } })),
      vote: jest.fn(async () => ({ status: 409, code: 'VOTING_CLOSED', error: 'voting’s closed.' })),
      joinTeam: jest.fn(async () => { throw new Error('mongo down'); }),
    };
    const snap = await request(app(service)).get('/pivot/hack/night-hack').set('X-JustGo-Device', ADA).set('X-Forwarded-For', '1.2.3.4, 5.6.7.8');
    expect(snap.status).toBe(200);
    expect(snap.headers['cache-control']).toBe('no-store');
    expect(snap.body).toEqual({ success: true, data: { ok: 1 } });
    expect(service.snapshot).toHaveBeenCalledWith(expect.anything(), 'night-hack', { deviceId: ADA, address: '5.6.7.8' });

    const vote = await request(app(service)).post('/pivot/hack/night-hack/votes').send({ teamId: 't_x', on: true });
    expect(vote.status).toBe(409);
    expect(vote.body).toEqual({ success: false, message: 'voting’s closed.', code: 'VOTING_CLOSED' });

    jest.spyOn(console, 'error').mockImplementation(() => {});
    const join = await request(app(service)).post('/pivot/hack/night-hack/teams/join').send({ code: 'K7QX' });
    expect(join.status).toBe(503);
    expect(join.body).toMatchObject({ success: false, code: 'HACK_UNAVAILABLE' });
  });

  it('404s everything when switched off', async () => {
    const instance = express();
    instance.use('/pivot/hack', createJustGoHackRouter({}, { disabled: true }));
    const response = await request(instance).get('/pivot/hack/night-hack');
    expect(response.status).toBe(404);
    expect(response.body.code).toBe('HACK_NOT_FOUND');
  });
});
