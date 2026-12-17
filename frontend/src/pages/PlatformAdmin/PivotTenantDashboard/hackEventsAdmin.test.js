import {
  blankHackForm,
  formatBytes,
  formatDuration,
  hackBodyFromForm,
  hackClipLink,
  hackEventPaths,
  hackFormFromEvent,
  hackFormFromJson,
  hackReportResolvePath,
  hackTeamBody,
  hackTeamForm,
  hackTeamPaths,
  hackTeamStatus,
  reorderedTeamIds,
  sortSchedule,
  toolsFromText,
  validateHackEventId,
} from './hackEventsAdmin';
import example from '../../../../../backend/docs/just-go-hack-night-hack.example.json';

const STORED = {
  status: 'open',
  definition: {
    title: 'Night Hack',
    host: 'Founders, Inc.',
    tagline: 'An evening to build. Then show us what works.',
    venue: 'Fort Mason, San Francisco',
    startsAt: '2026-12-20T00:00:00.000Z',
    endsAt: '2026-12-20T07:00:00.000Z',
    submissionsDueAt: null,
    links: [{ label: 'luma', url: 'https://luma.com/nighthack' }],
    brand: { wordmarkUrl: 'https://cdn.example/w.png', coverUrl: null, colors: { background: '#12020F', gradient: ['#00E5FF', '#FFE600'] } },
    copy: { 'feed.empty': 'no demos yet' },
    features: { vote: true, schedule: false, checkIn: true, submit: true },
    voting: { open: false },
    submit: { mode: 'demo', message: 'demo preview' },
  },
  announcement: { id: 'a_1', text: 'pizza’s here', tone: 'urgent', url: null, updatedAt: '2026-12-20T02:00:00.000Z' },
  schedule: [{ id: 'due', at: '2026-12-20T05:00:00.000Z', title: 'submissions due', detail: null }],
};

describe('hackEventsAdmin', () => {
  it('builds the admin paths and the clip link', () => {
    expect(hackEventPaths('night-hack')).toEqual({
      event: '/admin/pivot/hack-events/night-hack',
      image: '/admin/pivot/hack-events/night-hack/image',
      teams: '/admin/pivot/hack-events/night-hack/teams',
      reorder: '/admin/pivot/hack-events/night-hack/teams/reorder',
    });
    expect(hackTeamPaths('night-hack', 't_1')).toEqual({
      team: '/admin/pivot/hack-events/night-hack/teams/t_1',
      video: '/admin/pivot/hack-events/night-hack/teams/t_1/video',
      videoUpload: '/admin/pivot/hack-events/night-hack/teams/t_1/video/upload',
    });
    expect(hackReportResolvePath('night-hack', 'r1')).toBe('/admin/pivot/hack-events/night-hack/reports/r1/resolve');
    expect(hackClipLink({ city: 'sf', eventId: 'night-hack' })).toBe('https://justgo.lol/clip/sf?hack=night-hack');
  });

  it('checks event ids like the server', () => {
    expect(validateHackEventId('night-hack')).toBe('');
    expect(validateHackEventId('')).toMatch(/Give the event an id/);
    expect(validateHackEventId('Night_Hack')).toMatch(/lowercase/);
    expect(validateHackEventId('-x')).toMatch(/lowercase/);
    expect(validateHackEventId('x')).toMatch(/lowercase/);
  });

  it('round-trips a stored event through the form', () => {
    const form = hackFormFromEvent(STORED);
    expect(form.votingOpen).toBe(false);
    expect(form.features.schedule).toBe(false);
    expect(form.announcement).toEqual({ text: 'pizza’s here', tone: 'urgent', url: '' });
    const { body, errors } = hackBodyFromForm(form);
    expect(errors).toBeUndefined();
    expect(body.status).toBe('open');
    expect(body.event).toEqual({ ...STORED.definition });
    expect(body.announcement).toEqual({ text: 'pizza’s here', tone: 'urgent', url: null });
    expect(body.schedule).toEqual(STORED.schedule);
  });

  it('sends a blank form without empty values, and refuses copy that isn’t a JSON object', () => {
    const form = { ...blankHackForm(), title: ' Night Hack ', links: [{ label: '', url: '' }], schedule: [{ id: '', at: '', title: '', detail: '' }] };
    const { body } = hackBodyFromForm(form);
    expect(body.event).toMatchObject({
      title: 'Night Hack', host: null, startsAt: null, links: [], brand: { wordmarkUrl: null, coverUrl: null, colors: {} }, copy: {},
      submit: { mode: 'demo', message: undefined },
    });
    expect(body.announcement).toBeNull();
    expect(body.schedule).toEqual([]);
    expect(hackBodyFromForm({ ...form, copyText: '[1]' }).errors[0]).toMatch(/JSON object/);
    expect(hackBodyFromForm({ ...form, copyText: '{nope' }).errors[0]).toMatch(/JSON object/);
  });

  it('fills the form from the night-hack example', () => {
    const { eventId, form, error } = hackFormFromJson(JSON.stringify(example));
    expect(error).toBeUndefined();
    expect(eventId).toBe('night-hack');
    expect(form).toMatchObject({ title: 'Night Hack', host: 'Founders, Inc.', submitMode: 'demo', status: 'draft' });
    expect(form.colors.background).toBe('#12020F');
    expect(form.gradient).toHaveLength(5);
    expect(form.schedule.map((item) => item.title)).toEqual(['check-in', 'kickoff', 'pizza', 'submissions due', 'live demos', 'awards', 'wrap']);
    // The schedule's times survive the form in any time zone.
    const { body } = hackBodyFromForm(form);
    expect(body.schedule[0].at).toBe(new Date('2026-12-19T16:00:00-08:00').toISOString());
    expect(hackFormFromJson('nope').error).toMatch(/valid JSON/);
    expect(hackFormFromJson('{"title": "x"}').error).toMatch(/"event"/);
  });

  it('sorts schedule rows by time, keeping untimed rows last', () => {
    const rows = [{ at: '2026-12-19T21:00', title: 'b' }, { at: '', title: 'new' }, { at: '2026-12-19T16:00', title: 'a' }];
    expect(sortSchedule(rows).map((row) => row.title)).toEqual(['a', 'b', 'new']);
  });

  it('turns a team into a form and back, with its members’ ids and membersAt', () => {
    const team = {
      id: 't_1', name: 'Night Owls', tagline: null, bio: 'we build', location: 'table 12',
      members: [{ id: 'm_1', name: 'Ada', role: null, url: null, checkedIn: true }],
      links: [{ label: 'repo', url: 'https://github.com/x' }],
      tools: ['Swift', 'Claude'],
      membersAt: '2026-12-20T01:00:00.000Z',
    };
    const form = hackTeamForm(team);
    expect(form.toolsText).toBe('Swift, Claude');
    form.members.push({ id: null, name: ' Grace ', role: 'design', url: '', checkedIn: false }, { id: null, name: ' ', role: '', url: '' });
    expect(hackTeamBody(form)).toEqual({
      name: 'Night Owls',
      tagline: null,
      bio: 'we build',
      location: 'table 12',
      members: [
        { id: 'm_1', name: 'Ada', role: null, url: null },
        { id: undefined, name: 'Grace', role: 'design', url: null },
      ],
      links: [{ label: 'repo', url: 'https://github.com/x' }],
      tools: ['Swift', 'Claude'],
      membersAt: '2026-12-20T01:00:00.000Z',
    });
    expect(toolsFromText('a, b,, a, c, d, e, f, g, h, i')).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  });

  it('says where a team stands and formats its video', () => {
    expect(hackTeamStatus({ published: true, video: {} })).toEqual({ label: 'Published', tone: 'ok' });
    expect(hackTeamStatus({ published: false, video: null, source: 'clip' }).label).toBe('Checked in · needs video');
    expect(hackTeamStatus({ published: false, video: null, source: 'admin' }).label).toBe('Needs video');
    expect(hackTeamStatus({ published: false, video: {} }).label).toBe('Ready to publish');
    expect(formatDuration(74.2)).toBe('1:14');
    expect(formatDuration(null)).toBe('');
    expect(formatBytes(42 * 1024 * 1024)).toBe('42 MB');
    expect(formatBytes(1.5 * 1024 * 1024)).toBe('1.5 MB');
    expect(reorderedTeamIds([{ id: 'a' }, { id: 'b' }, { id: 'c' }], 2, -1)).toEqual(['a', 'c', 'b']);
    expect(reorderedTeamIds([{ id: 'a' }, { id: 'b' }], 0, -1)).toEqual(['a', 'b']);
  });
});
