const fs = require('fs');
const path = require('path');
const {
  CODE_ALPHABET,
  parseHackEvent,
  parseAnnouncement,
  parseSchedule,
  parseAwards,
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
        fonts: { title: null, mono: null },
      },
      copy: { 'feed.empty': 'nothing yet' },
      features: { vote: true, schedule: true, checkIn: true, submit: true },
      voting: { open: false },
      submit: { mode: 'demo', message: expect.stringMatching(/demo preview/) },
      phase: null,
      onStageTeamId: null,
      intro: null,
      demo: false,
    });
  });

  it('refuses an event it can’t promise the clip, with every reason', () => {
    const { errors } = parseHackEvent({
      startsAt: 'tonight',
      endsAt: '2020-01-01T00:00:00Z',
      links: [{ label: 'site', url: 'http://insecure.example' }],
      brand: { coverUrl: 'ftp://x', colors: { accent: 'pink', gradient: ['#FFFFFF'] }, fonts: { title: 'http://x/a.otf' } },
      submit: { mode: 'upload' },
    });
    expect(errors).toEqual(expect.arrayContaining([
      'title is required',
      'startsAt: not a date',
      expect.stringMatching(/^links\[0\]/),
      'brand.coverUrl: an https:// url',
      'brand.colors.accent: #RRGGBB',
      'brand.fonts.title: an https:// url',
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
    expect(event.phase).toBeNull();
    expect(event.brand.fonts.title).toMatch(/^https:\/\/.+ApfelGrotezk-Regular\.otf$/);
    expect(event.brand.colors).toMatchObject({ secondary: '#670598', alert: '#F12E0A', prompt: '#FCFCF0' });
    expect(event.intro).toEqual({
      layout: 'card',
      imageUrl: 'https://images.lumacdn.com/event-covers/r1/24ead38c-7d9b-48bf-a3ff-24e7a74c0398.png',
      imageEnd: null,
      color: '#180709',
      align: 'left',
      presenter: { name: 'founders, inc.', label: '{name} presents', logoUrl: null },
      kicker: null,
      title: 'night hack',
      body: 'come make something you want to show off.',
      facts: [],
      cta: 'step in',
      link: null,
    });
    expect(parseAwards(example.awards)).toEqual({ awards: [] });
  });
});

describe('the night arc: phase, on stage, intro', () => {
  const base = { title: 'Night Hack' };

  it('takes a phase or null for auto, and refuses anything else', () => {
    for (const phase of ['doors', 'hacking', 'judging', 'demos', 'awards', 'wrap']) {
      expect(parseHackEvent({ ...base, phase }).event.phase).toBe(phase);
    }
    expect(parseHackEvent({ ...base, phase: '' }).event.phase).toBeNull();
    expect(parseHackEvent({ ...base, phase: null }).event.phase).toBeNull();
    expect(parseHackEvent({ ...base, phase: 'Hacking' }).errors).toEqual([expect.stringMatching(/^phase: one of doors, hacking/)]);
    expect(parseHackEvent({ ...base, phase: 2 }).errors).toHaveLength(1);
  });

  it('keeps a well-formed on-stage team id and drops anything else to null', () => {
    expect(parseHackEvent({ ...base, onStageTeamId: 't_abc123' }).event.onStageTeamId).toBe('t_abc123');
    expect(parseHackEvent({ ...base, onStageTeamId: 'abc' }).event.onStageTeamId).toBeNull();
    expect(parseHackEvent({ ...base, onStageTeamId: { $ne: null } }).event.onStageTeamId).toBeNull();
  });

  it('fills in the intro’s defaults, trims to its caps and drops blank pieces', () => {
    const { event, errors } = parseHackEvent({
      ...base,
      intro: {
        imageUrl: 'https://cdn.example/poster.png',
        imageEnd: 0.5,
        color: '#1a1714',
        presenter: { name: '  ', label: 'presents' },
        kicker: 'k'.repeat(70),
        title: 't'.repeat(70),
        body: '  come   make\nsomething ',
        facts: [{ label: 'when', value: 'tonight' }, { label: 'where' }, { label: 'l'.repeat(20), value: 'v'.repeat(90) }],
        cta: 'c'.repeat(30),
        link: { label: '', url: '' },
        junk: true,
      },
    });
    expect(errors).toBeUndefined();
    expect(event.intro).toEqual({
      layout: 'poster',
      imageUrl: 'https://cdn.example/poster.png',
      // Only a backdrop fades.
      imageEnd: null,
      color: '#1A1714',
      align: 'left',
      presenter: null,
      kicker: 'k'.repeat(60),
      title: 't'.repeat(60),
      body: 'come make something',
      facts: [{ label: 'when', value: 'tonight' }, { label: 'l'.repeat(16), value: 'v'.repeat(80) }],
      cta: 'c'.repeat(24),
      link: null,
    });
    const backdrop = parseHackEvent({
      ...base,
      intro: {
        layout: 'backdrop', align: 'center', imageEnd: '0.623',
        presenter: { name: 'founders, inc.', label: 'x'.repeat(50), logoUrl: 'https://cdn.example/logo.png' },
        link: { label: 'luma', url: 'https://luma.com/nighthack' },
      },
    }).event.intro;
    expect(backdrop).toMatchObject({
      layout: 'backdrop',
      align: 'center',
      imageEnd: 0.62,
      presenter: { name: 'founders, inc.', label: 'x'.repeat(40), logoUrl: 'https://cdn.example/logo.png' },
      link: { label: 'luma', url: 'https://luma.com/nighthack' },
    });
    expect(parseHackEvent({ ...base, intro: null }).event.intro).toBeNull();
  });

  it('refuses an intro it can’t draw, with every reason', () => {
    const { errors } = parseHackEvent({
      ...base,
      intro: {
        layout: 'carousel',
        align: 'right',
        imageUrl: 'http://cdn.example/poster.png',
        imageEnd: 0.99,
        color: 'black',
        presenter: { name: 'f', logoUrl: 'javascript:alert(1)' },
        facts: Array.from({ length: 5 }, (_, i) => ({ label: `l${i}`, value: `v${i}` })),
        link: { label: 'luma', url: 'http://luma.com' },
      },
    });
    expect(errors).toEqual([
      'intro.layout: "poster", "backdrop" or "card"',
      'intro.align: "left" or "center"',
      'intro.imageUrl: an https:// url',
      'intro.imageEnd: a number from 0.3 to 0.95',
      'intro.color: #RRGGBB',
      'intro.presenter.logoUrl: an https:// url',
      'intro.facts: 4 at most',
      'intro.link: needs a label and an https:// url',
    ]);
    expect(parseHackEvent({ ...base, intro: 'poster' }).errors).toEqual(['intro: an object or null']);
    expect(parseHackEvent({ ...base, intro: { imageEnd: 0.1 } }).errors).toEqual(['intro.imageEnd: a number from 0.3 to 0.95']);
  });
});

describe('parseAwards', () => {
  it('sorts by place, drops ids that aren’t team ids, and lets a team win twice', () => {
    expect(parseAwards([
      { teamId: 't_bbbbbb', place: 2, title: '  best   design ' },
      { teamId: 't_aaaaaa', place: 1 },
      { teamId: 'nope', place: 3 },
      { teamId: 't_aaaaaa', place: '4', title: 'x'.repeat(50) },
    ])).toEqual({
      awards: [
        { teamId: 't_aaaaaa', place: 1, title: null },
        { teamId: 't_bbbbbb', place: 2, title: 'best design' },
        { teamId: 't_aaaaaa', place: 4, title: 'x'.repeat(40) },
      ],
    });
    expect(parseAwards(undefined)).toEqual({ awards: [] });
    expect(parseAwards(null)).toEqual({ awards: [] });
  });

  it('refuses places that aren’t 1 to 10 or are used twice, and more than ten awards', () => {
    expect(parseAwards([
      { teamId: 't_aaaaaa', place: 0 },
      { teamId: 't_aaaaaa', place: 1.5 },
      { teamId: 't_aaaaaa', place: 11 },
      { teamId: 't_aaaaaa', place: true },
      { teamId: 't_aaaaaa', place: 1 },
      { teamId: 't_bbbbbb', place: 1 },
    ]).errors).toEqual([
      'awards[0]: place is a whole number from 1 to 10',
      'awards[1]: place is a whole number from 1 to 10',
      'awards[2]: place is a whole number from 1 to 10',
      'awards[3]: place is a whole number from 1 to 10',
      'awards[5]: place 1 is taken',
    ]);
    expect(parseAwards(Array.from({ length: 11 }, (_, i) => ({ teamId: 't_aaaaaa', place: (i % 10) + 1 }))).errors)
      .toContain('awards: 10 at most');
    expect(parseAwards({}).errors).toEqual(['awards: a list']);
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

describe('demo night flag', () => {
  it('is on only when exactly true', () => {
    expect(parseHackEvent({ title: 'Night Hack', demo: true }).event.demo).toBe(true);
    expect(parseHackEvent({ title: 'Night Hack', demo: 'yes' }).event.demo).toBe(false);
    expect(parseHackEvent({ title: 'Night Hack' }).event.demo).toBe(false);
  });
});
