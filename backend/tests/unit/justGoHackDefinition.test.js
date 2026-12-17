const fs = require('fs');
const path = require('path');
const {
  CODE_ALPHABET,
  parseHackEvent,
  parseAnnouncement,
  parseSchedule,
  parseTeamCard,
  checkName,
  normalizeCode,
  makeCode,
} = require('../../services/justGoHack/hackDefinition');

describe('parseHackEvent', () => {
  it('trims to the contract, drops unknown keys and fills in the switches', () => {
    const { event, errors } = parseHackEvent({
      title: '  Night   Hack ',
      host: 'Founders, Inc.',
      junk: true,
      startsAt: '2026-12-19T16:00:00-08:00',
      links: [{ label: 'luma', url: 'https://luma.com/nighthack', extra: 1 }],
      brand: { wordmarkUrl: 'https://cdn.example/w.png', colors: { background: '#12020f', gradient: ['#00E5FF', '#FFE600'], nope: '#000000' } },
      copy: { 'feed.empty': 'nothing yet', 'bad key!': 'x' },
      voting: { open: false },
    });
    expect(errors).toBeUndefined();
    expect(event).toEqual({
      title: 'Night Hack',
      host: 'Founders, Inc.',
      tagline: null,
      venue: null,
      startsAt: '2026-12-20T00:00:00.000Z',
      endsAt: null,
      submissionsDueAt: null,
      links: [{ label: 'luma', url: 'https://luma.com/nighthack' }],
      brand: {
        wordmarkUrl: 'https://cdn.example/w.png',
        coverUrl: null,
        colors: { background: '#12020F', gradient: ['#00E5FF', '#FFE600'] },
      },
      copy: { 'feed.empty': 'nothing yet' },
      features: { vote: true, schedule: true, checkIn: true, submit: true },
      voting: { open: false },
      submit: { mode: 'demo', message: expect.stringMatching(/demo preview/) },
    });
  });

  it('refuses an event it can’t promise the clip, with every reason', () => {
    const { errors } = parseHackEvent({
      startsAt: 'tonight',
      endsAt: '2020-01-01T00:00:00Z',
      links: [{ label: 'site', url: 'http://insecure.example' }],
      brand: { coverUrl: 'ftp://x', colors: { accent: 'pink', gradient: ['#FFFFFF'] } },
      submit: { mode: 'upload' },
    });
    expect(errors).toEqual(expect.arrayContaining([
      'title is required',
      'startsAt: not a date',
      expect.stringMatching(/^links\[0\]/),
      'brand.coverUrl: an https:// url',
      'brand.colors.accent: #RRGGBB',
      expect.stringMatching(/^brand.colors.gradient/),
      expect.stringMatching(/^submit.mode/),
    ]));
    expect(parseHackEvent({ title: 'x', startsAt: '2026-12-19T20:00:00Z', endsAt: '2026-12-19T19:00:00Z' }).errors)
      .toEqual(['endsAt must be after startsAt']);
    expect(parseHackEvent(null).errors).toBeDefined();
  });

  it('accepts the night-hack example as written', () => {
    const example = JSON.parse(fs.readFileSync(path.join(__dirname, '../../docs/just-go-hack-night-hack.example.json'), 'utf8'));
    expect(example.eventId).toBe('night-hack');
    const { event, errors } = parseHackEvent(example.event);
    expect(errors).toBeUndefined();
    expect(event.submit.mode).toBe('demo');
    expect(event.links).toEqual([{ label: 'luma', url: 'https://luma.com/nighthack' }]);
    const schedule = parseSchedule(example.schedule);
    expect(schedule.errors).toBeUndefined();
    expect(schedule.schedule.map((item) => item.at)).toEqual([...schedule.schedule.map((item) => item.at)].sort());
  });
});

describe('parseSchedule and parseAnnouncement', () => {
  it('sorts the schedule, makes missing ids and refuses bad rows', () => {
    const { schedule } = parseSchedule([
      { id: 'due', at: '2026-12-19T21:00:00-08:00', title: 'submissions due' },
      { at: '2026-12-19T16:00:00-08:00', title: 'check-in', detail: '  team formation ' },
    ]);
    expect(schedule.map((item) => item.title)).toEqual(['check-in', 'submissions due']);
    expect(schedule[0]).toMatchObject({ id: expect.stringMatching(/^s_/), detail: 'team formation' });
    expect(schedule[1]).toEqual({ id: 'due', at: '2026-12-20T05:00:00.000Z', title: 'submissions due', detail: null });
    expect(parseSchedule([{ at: 'nope' }]).errors).toEqual(['schedule[0]: at must be a date', 'schedule[0]: title is required']);
    expect(parseSchedule([{ id: 'a', at: '2026-12-19T21:00:00Z', title: 'x' }, { id: 'a', at: '2026-12-19T22:00:00Z', title: 'y' }]).errors)
      .toEqual(['schedule[1]: duplicate id']);
  });

  it('keeps an announcement’s id until its words change, and clears on empty text', () => {
    const first = parseAnnouncement({ text: 'pizza’s here' }, null, new Date('2026-12-20T02:00:00Z')).announcement;
    expect(first).toEqual({ id: expect.stringMatching(/^a_/), text: 'pizza’s here', tone: 'info', url: null, updatedAt: '2026-12-20T02:00:00.000Z' });
    expect(parseAnnouncement({ text: 'pizza’s here', tone: 'info' }, first).announcement).toBe(first);
    expect(parseAnnouncement({ text: 'pizza’s here', tone: 'urgent' }, first).announcement.id).not.toBe(first.id);
    expect(parseAnnouncement(undefined, first).announcement).toBe(first);
    expect(parseAnnouncement({ text: '  ' }, first).announcement).toBeNull();
    expect(parseAnnouncement({ text: 'x', tone: 'loud' }).errors).toBeDefined();
  });
});

describe('parseTeamCard', () => {
  it('caps the card and keeps a checked-in member’s device link by id', () => {
    const existing = [{ id: 'm_1', name: 'Ada', deviceId: 'device-aaaa' }];
    const { card, errors } = parseTeamCard({
      name: 'Night Owls',
      bio: 'line one\n\n\n\nline two',
      members: [
        { id: 'm_1', name: 'Ada L', role: 'eng' },
        { id: 'm_1', name: 'Impostor' },
        { name: 'Grace', url: 'https://grace.dev' },
      ],
      tools: ['Swift', 'swift ', 'Swift', 'Claude'],
    }, { existingMembers: existing });
    expect(errors).toBeUndefined();
    expect(card.bio).toBe('line one\n\nline two');
    expect(card.members[0]).toEqual({ id: 'm_1', name: 'Ada L', role: 'eng', url: null, deviceId: 'device-aaaa' });
    // The same stored id can't carry the device link twice.
    expect(card.members[1]).toMatchObject({ name: 'Impostor', deviceId: null });
    expect(card.members[1].id).not.toBe('m_1');
    expect(card.members[2]).toMatchObject({ name: 'Grace', url: 'https://grace.dev', deviceId: null });
    expect(card.tools).toEqual(['Swift', 'swift', 'Claude']);
  });

  it('refuses more than four members, eight tools or a non-https link', () => {
    const { errors } = parseTeamCard({
      name: '',
      members: Array.from({ length: 5 }, (_, i) => ({ name: `m${i}` })),
      tools: Array.from({ length: 9 }, (_, i) => `t${i}`),
      links: [{ label: 'repo', url: 'http://github.com/x' }],
      published: 'yes',
    });
    expect(errors).toEqual(expect.arrayContaining([
      'name is required',
      'members: 4 at most',
      'tools: 8 at most',
      expect.stringMatching(/^links\[0\]/),
      'published: true or false',
    ]));
  });
});

describe('names and codes', () => {
  it('tidies names and refuses links and anything the filter catches', () => {
    expect(checkName('  night   owls ', 40)).toEqual({ ok: true, name: 'night owls' });
    expect(checkName('acme.ai', 40)).toEqual({ ok: true, name: 'acme.ai' });
    expect(checkName('', 40).ok).toBe(false);
    expect(checkName('www.spam.example', 40).ok).toBe(false);
    expect(checkName('x'.repeat(50), 40).name).toHaveLength(40);
    expect(checkName('rude', 40, (text) => text === 'rude')).toEqual({ ok: false, message: 'keep it friendly. try another name.' });
  });

  it('makes 4-character codes without 0, O, 1 or I, and reads them back case-insensitively', () => {
    expect(CODE_ALPHABET).not.toMatch(/[01IO]/);
    for (let i = 0; i < 200; i += 1) expect(makeCode()).toMatch(/^[A-HJ-NP-Z2-9]{4}$/);
    expect(makeCode(() => Buffer.from([0, 31, 32, 255]))).toBe('A9A9');
    expect(normalizeCode(' k7qx ')).toBe('K7QX');
    expect(normalizeCode('k7-qx')).toBe('K7QX');
    expect(normalizeCode('K0QX')).toBe('');
    expect(normalizeCode('K7Q')).toBe('');
    expect(normalizeCode(undefined)).toBe('');
  });
});
