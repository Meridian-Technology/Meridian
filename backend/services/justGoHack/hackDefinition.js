const crypto = require('crypto');
const { isProfane: defaultIsProfane } = require('../profanityFilterService');

/**
 * A Just Go Hack night as an organizer hands it over (`docs/just-go-hack.md`):
 * the event's details and look, its announcement, its schedule and its team
 * cards. Everything is checked and trimmed here; unknown keys are dropped,
 * so what's stored is exactly what the clip is promised.
 */

const EVENT_ID = /^[a-z0-9][a-z0-9-]{1,47}$/;
const DEVICE_ID = /^[A-Za-z0-9_-]{8,128}$/;
const ITEM_ID = /^[A-Za-z0-9_-]{1,40}$/;
const TEAM_ID = /^t_[A-Za-z0-9]{6,32}$/;
const COLOR = /^#[0-9A-Fa-f]{6}$/;
const COPY_KEY = /^[A-Za-z0-9_.-]{1,48}$/;
const STATUSES = ['draft', 'open', 'closed'];
// `secondary`, `alert` and `prompt` dress the clip's scene blocks (the watcher
// choice and team step, pencils down, the question screens).
const COLOR_KEYS = ['background', 'surface', 'text', 'muted', 'accent', 'accentText', 'secondary', 'alert', 'prompt'];
/** The night's own type, loaded by the clip at runtime (.otf/.ttf over https). */
const FONT_KEYS = ['title', 'mono'];
const SUBMIT_MODES = ['demo', 'closed'];
const TONES = ['info', 'urgent'];
/** The night's arc, in order. `null` on the event means "auto": the clip works it out from the times. */
const PHASES = ['doors', 'hacking', 'judging', 'demos', 'awards', 'wrap'];
const INTRO_LAYOUTS = ['poster', 'backdrop', 'card'];
const INTRO_ALIGNS = ['left', 'center'];
const INTRO_IMAGE_END = Object.freeze({ min: 0.3, max: 0.95 });

/** No 0/O/1/I: codes are read off a phone and typed into another. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 4;

const LIMITS = Object.freeze({
  title: 80,
  host: 60,
  tagline: 140,
  venue: 80,
  links: 4,
  linkLabel: 24,
  copyEntries: 80,
  copyText: 200,
  submitMessage: 200,
  announcement: 200,
  scheduleItems: 30,
  scheduleTitle: 60,
  scheduleDetail: 140,
  teamName: 40,
  teamTagline: 90,
  teamBio: 600,
  teamLocation: 60,
  members: 4,
  memberName: 32,
  memberRole: 32,
  teamLinks: 4,
  tools: 8,
  tool: 24,
  reason: 280,
  gradient: 6,
  introTitle: 60,
  introKicker: 60,
  introBody: 200,
  presenterName: 60,
  presenterLabel: 40,
  facts: 4,
  factLabel: 16,
  factValue: 80,
  cta: 24,
  awards: 10,
  awardPlace: 10,
  awardTitle: 40,
});

const DEFAULT_SUBMIT_MESSAGE = {
  demo: 'demo preview: uploads are off here. organizers add team videos.',
  closed: 'submissions are closed.',
};

function str(value, max) {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, max).trim() : undefined;
}

/** Like `str`, but keeps line breaks (bios). */
function paragraph(value, max) {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  return text ? text.slice(0, max).trim() : undefined;
}

function httpsUrl(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > 2048 || !/^https:\/\/[^\s/]+\.[^\s]*$/i.test(text)) return undefined;
  return text;
}

function compact(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
}

/** ISO string, `null` for empty, or `undefined` when it isn't a date. */
function isoOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' && !(value instanceof Date)) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function parseLinks(value, max, errors, where) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    errors.push(`${where}: a list`);
    return [];
  }
  if (value.length > max) errors.push(`${where}: ${max} at most`);
  const links = [];
  value.slice(0, max).forEach((link, index) => {
    const label = str(link?.label, LIMITS.linkLabel);
    const url = httpsUrl(link?.url);
    if (!label || !url) errors.push(`${where}[${index}]: needs a label and an https:// url`);
    else links.push({ label, url });
  });
  return links;
}

function parseColors(value, errors) {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    errors.push('brand.colors: an object');
    return {};
  }
  const colors = {};
  for (const key of COLOR_KEYS) {
    const color = value[key];
    if (color === undefined || color === null || color === '') continue;
    if (!COLOR.test(String(color))) errors.push(`brand.colors.${key}: #RRGGBB`);
    else colors[key] = String(color).toUpperCase();
  }
  if (value.gradient !== undefined && value.gradient !== null) {
    const gradient = Array.isArray(value.gradient) ? value.gradient : [];
    if (!Array.isArray(value.gradient) || gradient.length < 2 || gradient.length > LIMITS.gradient
      || !gradient.every((color) => COLOR.test(String(color)))) {
      errors.push(`brand.colors.gradient: 2 to ${LIMITS.gradient} #RRGGBB colors`);
    } else {
      colors.gradient = gradient.map((color) => String(color).toUpperCase());
    }
  }
  return colors;
}

function parseCopy(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value)
    .filter(([key, text]) => COPY_KEY.test(key) && str(text, LIMITS.copyText))
    .slice(0, LIMITS.copyEntries)
    .map(([key, text]) => [key, str(text, LIMITS.copyText)]));
}

function flag(value, fallback = true) {
  return typeof value === 'boolean' ? value : fallback;
}

/** `#RRGGBB` (uppercased), `null` for empty, or `undefined` when it isn't a colour. */
function colorOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  return COLOR.test(String(value)) ? String(value).toUpperCase() : undefined;
}

/** `https://…`, `null` for empty, or `undefined` when it isn't an https url. */
function urlOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  return httpsUrl(value);
}

/**
 * The poster intro (`event.intro`): `null`, or every key present. Blank
 * pieces are dropped (a fact without both halves, a presenter without a
 * name, an all-blank link); what's clearly wrong (a layout, an http link,
 * a colour) is an error, like the rest of the definition.
 */
function parseIntro(value, errors) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    errors.push('intro: an object or null');
    return null;
  }
  const blank = (raw) => raw === undefined || raw === null || raw === '';

  const layout = blank(value.layout) ? 'poster' : value.layout;
  if (!INTRO_LAYOUTS.includes(layout)) errors.push('intro.layout: "poster", "backdrop" or "card"');
  const align = blank(value.align) ? 'left' : value.align;
  if (!INTRO_ALIGNS.includes(align)) errors.push('intro.align: "left" or "center"');

  const imageUrl = urlOrNull(value.imageUrl);
  if (imageUrl === undefined) errors.push('intro.imageUrl: an https:// url');
  let imageEnd = null;
  if (!blank(value.imageEnd)) {
    const number = Number(value.imageEnd);
    if (typeof value.imageEnd === 'boolean' || !Number.isFinite(number)
      || number < INTRO_IMAGE_END.min || number > INTRO_IMAGE_END.max) {
      errors.push(`intro.imageEnd: a number from ${INTRO_IMAGE_END.min} to ${INTRO_IMAGE_END.max}`);
    } else if (layout === 'backdrop') {
      // Only a backdrop fades out partway down; other layouts ignore it.
      imageEnd = Math.round(number * 100) / 100;
    }
  }
  const color = colorOrNull(value.color);
  if (color === undefined) errors.push('intro.color: #RRGGBB');

  let presenter = null;
  if (value.presenter !== undefined && value.presenter !== null) {
    if (typeof value.presenter !== 'object' || Array.isArray(value.presenter)) {
      errors.push('intro.presenter: an object or null');
    } else {
      const logoUrl = urlOrNull(value.presenter.logoUrl);
      if (logoUrl === undefined) errors.push('intro.presenter.logoUrl: an https:// url');
      const name = str(value.presenter.name, LIMITS.presenterName);
      if (name) {
        presenter = { name, label: str(value.presenter.label, LIMITS.presenterLabel) || null, logoUrl: logoUrl || null };
      }
    }
  }

  let facts = [];
  if (value.facts !== undefined && value.facts !== null) {
    if (!Array.isArray(value.facts)) errors.push('intro.facts: a list');
    else {
      facts = value.facts
        .map((fact) => ({ label: str(fact?.label, LIMITS.factLabel), value: str(fact?.value, LIMITS.factValue) }))
        .filter((fact) => fact.label && fact.value);
      if (facts.length > LIMITS.facts) errors.push(`intro.facts: ${LIMITS.facts} at most`);
      facts = facts.slice(0, LIMITS.facts);
    }
  }

  let link = null;
  if (value.link !== undefined && value.link !== null) {
    const label = str(value.link?.label, LIMITS.linkLabel);
    const url = httpsUrl(value.link?.url);
    const typed = typeof value.link === 'object' && (label || !blank(value.link.url));
    if (typed && (!label || !url)) errors.push('intro.link: needs a label and an https:// url');
    else if (typed) link = { label, url };
  }

  return {
    layout,
    imageUrl: imageUrl || null,
    imageEnd,
    color: color || null,
    align,
    presenter,
    kicker: str(value.kicker, LIMITS.introKicker) || null,
    title: str(value.title, LIMITS.introTitle) || null,
    body: str(value.body, LIMITS.introBody) || null,
    facts,
    cta: str(value.cta, LIMITS.cta) || null,
    link,
  };
}

/** `null` for auto, a phase, or `undefined` when it isn't one. */
function parsePhase(value) {
  if (value === undefined || value === null || value === '') return null;
  return PHASES.includes(value) ? value : undefined;
}

/** A team id in the right form, or `null`. Whether it's a team of this event is checked on save. */
function teamIdOrNull(value) {
  return typeof value === 'string' && TEAM_ID.test(value) ? value : null;
}

/**
 * The `event` object of the snapshot, minus its `id`. Returns `{event}` or
 * `{errors}`. Missing switches default to on; dates are stored as ISO.
 */
function parseHackEvent(value) {
  const errors = [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { errors: ['event must be a JSON object'] };
  const title = str(value.title, LIMITS.title);
  if (!title) errors.push('title is required');

  const dates = {};
  for (const key of ['startsAt', 'endsAt', 'submissionsDueAt']) {
    dates[key] = isoOrNull(value[key]);
    if (dates[key] === undefined) {
      errors.push(`${key}: not a date`);
      dates[key] = null;
    }
  }
  if (dates.startsAt && dates.endsAt && dates.endsAt <= dates.startsAt) errors.push('endsAt must be after startsAt');

  const links = parseLinks(value.links, LIMITS.links, errors, 'links');
  const brand = value.brand && typeof value.brand === 'object' ? value.brand : {};
  for (const key of ['wordmarkUrl', 'coverUrl']) {
    if (brand[key] && !httpsUrl(brand[key])) errors.push(`brand.${key}: an https:// url`);
  }
  const colors = parseColors(brand.colors, errors);
  const fontsIn = brand.fonts && typeof brand.fonts === 'object' ? brand.fonts : {};
  const fonts = {};
  for (const key of FONT_KEYS) {
    if (!fontsIn[key]) fonts[key] = null;
    else if (!httpsUrl(fontsIn[key])) errors.push(`brand.fonts.${key}: an https:// url`);
    else fonts[key] = httpsUrl(fontsIn[key]);
  }

  const submit = value.submit && typeof value.submit === 'object' ? value.submit : {};
  if (submit.mode !== undefined && !SUBMIT_MODES.includes(submit.mode)) errors.push('submit.mode: "demo" or "closed"');
  const mode = SUBMIT_MODES.includes(submit.mode) ? submit.mode : 'demo';
  const features = value.features && typeof value.features === 'object' ? value.features : {};
  const phase = parsePhase(value.phase);
  if (phase === undefined) errors.push(`phase: one of ${PHASES.join(', ')}, or null for auto`);
  const intro = parseIntro(value.intro, errors);

  if (errors.length) return { errors };
  return {
    event: {
      title,
      host: str(value.host, LIMITS.host) || null,
      tagline: str(value.tagline, LIMITS.tagline) || null,
      venue: str(value.venue, LIMITS.venue) || null,
      ...dates,
      links,
      brand: {
        wordmarkUrl: httpsUrl(brand.wordmarkUrl) || null,
        coverUrl: httpsUrl(brand.coverUrl) || null,
        colors,
        fonts,
      },
      copy: parseCopy(value.copy),
      features: {
        vote: flag(features.vote),
        schedule: flag(features.schedule),
        checkIn: flag(features.checkIn),
        submit: flag(features.submit),
      },
      voting: { open: flag(value.voting?.open) },
      submit: { mode, message: str(submit.message, LIMITS.submitMessage) || DEFAULT_SUBMIT_MESSAGE[mode] },
      phase,
      onStageTeamId: teamIdOrNull(value.onStageTeamId),
      intro,
      // Demo night: each phone plays the whole night on its own short clock
      // and writes nothing back (for a QR people try away from the event).
      demo: value.demo === true,
    },
  };
}

function parseStatus(value) {
  return STATUSES.includes(value) ? value : undefined;
}

/**
 * The pinned announcement. Empty text clears it. The id changes only when
 * the text, tone or link changes, so the clip can tell a new one apart.
 */
function parseAnnouncement(value, previous = null, now = new Date()) {
  if (value === undefined) return { announcement: previous };
  if (value === null) return { announcement: null };
  if (typeof value !== 'object' || Array.isArray(value)) return { errors: ['announcement: an object or null'] };
  const text = str(value.text, LIMITS.announcement);
  if (!text) return { announcement: null };
  const tone = value.tone === undefined || value.tone === null || value.tone === '' ? 'info' : value.tone;
  if (!TONES.includes(tone)) return { errors: ['announcement.tone: "info" or "urgent"'] };
  if (value.url && !httpsUrl(value.url)) return { errors: ['announcement.url: an https:// url'] };
  const url = httpsUrl(value.url) || null;
  if (previous && previous.text === text && previous.tone === tone && previous.url === url) {
    return { announcement: previous };
  }
  return {
    announcement: { id: `a_${crypto.randomBytes(5).toString('hex')}`, text, tone, url, updatedAt: new Date(now).toISOString() },
  };
}

function parseSchedule(value) {
  if (value === undefined || value === null) return { schedule: [] };
  if (!Array.isArray(value)) return { errors: ['schedule: a list'] };
  const errors = [];
  if (value.length > LIMITS.scheduleItems) errors.push(`schedule: ${LIMITS.scheduleItems} items at most`);
  const seen = new Set();
  const schedule = [];
  value.slice(0, LIMITS.scheduleItems).forEach((item, index) => {
    const where = `schedule[${index}]`;
    const at = isoOrNull(item?.at);
    const title = str(item?.title, LIMITS.scheduleTitle);
    if (!at) errors.push(`${where}: at must be a date`);
    if (!title) errors.push(`${where}: title is required`);
    let id = str(item?.id, 40);
    if (id && !ITEM_ID.test(id)) errors.push(`${where}: id must be letters, numbers, - or _`);
    if (!id) id = `s_${crypto.randomBytes(4).toString('hex')}`;
    if (seen.has(id)) errors.push(`${where}: duplicate id`);
    seen.add(id);
    if (at && title) schedule.push({ id, at, title, detail: str(item?.detail, LIMITS.scheduleDetail) || null });
  });
  if (errors.length) return { errors };
  schedule.sort((a, b) => a.at.localeCompare(b.at));
  return { schedule };
}

/**
 * The awards, `[{teamId, place, title}]` sorted by place. Places are
 * whole numbers from 1 to 10, each used once; a team may win more than
 * one. Ids that aren't team ids are dropped here, and teams that aren't
 * this event's are dropped on save (and unpublished ones from the snapshot).
 */
function parseAwards(value) {
  if (value === undefined || value === null) return { awards: [] };
  if (!Array.isArray(value)) return { errors: ['awards: a list'] };
  const errors = [];
  if (value.length > LIMITS.awards) errors.push(`awards: ${LIMITS.awards} at most`);
  const places = new Set();
  const awards = [];
  value.slice(0, LIMITS.awards).forEach((award, index) => {
    const where = `awards[${index}]`;
    const place = Number(award?.place);
    if (typeof award?.place === 'boolean' || award?.place === null || award?.place === ''
      || !Number.isInteger(place) || place < 1 || place > LIMITS.awardPlace) {
      errors.push(`${where}: place is a whole number from 1 to ${LIMITS.awardPlace}`);
      return;
    }
    if (places.has(place)) errors.push(`${where}: place ${place} is taken`);
    places.add(place);
    const teamId = teamIdOrNull(award?.teamId);
    if (teamId) awards.push({ teamId, place, title: str(award?.title, LIMITS.awardTitle) || null });
  });
  if (errors.length) return { errors };
  awards.sort((a, b) => a.place - b.place);
  return { awards };
}

/**
 * An organizer's team card. Members are matched to the stored ones by `id`,
 * so a member who checked in from the clip keeps their device link when the
 * card is edited. Returns `{card}` or `{errors}`; `published` and `order`
 * are passed through when given.
 */
function parseTeamCard(value, { existingMembers = [] } = {}) {
  const errors = [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { errors: ['the team must be a JSON object'] };
  const name = str(value.name, LIMITS.teamName);
  if (!name) errors.push('name is required');

  const byId = new Map(existingMembers.map((member) => [member.id, member]));
  const rawMembers = Array.isArray(value.members) ? value.members : [];
  if (value.members !== undefined && !Array.isArray(value.members)) errors.push('members: a list');
  if (rawMembers.length > LIMITS.members) errors.push(`members: ${LIMITS.members} at most`);
  const members = [];
  rawMembers.slice(0, LIMITS.members).forEach((member, index) => {
    const memberName = str(member?.name, LIMITS.memberName);
    if (!memberName) {
      errors.push(`members[${index}]: name is required`);
      return;
    }
    if (member?.url && !httpsUrl(member.url)) errors.push(`members[${index}]: url must be https://`);
    const existing = typeof member?.id === 'string' ? byId.get(member.id) : undefined;
    // A stored member can be matched once, so a device link is never copied.
    if (existing) byId.delete(existing.id);
    members.push({
      id: existing ? existing.id : newMemberId(),
      name: memberName,
      role: str(member?.role, LIMITS.memberRole) || null,
      url: httpsUrl(member?.url) || null,
      deviceId: existing?.deviceId || null,
    });
  });

  const links = parseLinks(value.links, LIMITS.teamLinks, errors, 'links');
  let tools = [];
  if (value.tools !== undefined && value.tools !== null) {
    if (!Array.isArray(value.tools)) errors.push('tools: a list');
    else {
      tools = [...new Set(value.tools.map((tool) => str(tool, LIMITS.tool)).filter(Boolean))];
      if (tools.length > LIMITS.tools) errors.push(`tools: ${LIMITS.tools} at most`);
      tools = tools.slice(0, LIMITS.tools);
    }
  }
  if (value.published !== undefined && typeof value.published !== 'boolean') errors.push('published: true or false');
  if (value.order !== undefined && !Number.isFinite(Number(value.order))) errors.push('order: a number');

  if (errors.length) return { errors };
  return {
    card: compact({
      name,
      tagline: str(value.tagline, LIMITS.teamTagline) || null,
      bio: paragraph(value.bio, LIMITS.teamBio) || null,
      location: str(value.location, LIMITS.teamLocation) || null,
      members,
      links,
      tools,
      published: value.published,
      order: value.order === undefined ? undefined : Number(value.order),
    }),
  };
}

/**
 * A team or member name from the clip, tidied, or why it won't do. Names are
 * shown to the whole room, so they go through the profanity filter and
 * can't carry a link.
 */
function checkName(raw, max, isProfane = defaultIsProfane) {
  const name = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
  if (!name) return { ok: false, message: 'type a name first.' };
  if (/https?:|www\./i.test(name)) return { ok: false, message: 'just a name, no links.' };
  let profane = false;
  try {
    profane = isProfane(name);
  } catch {
    profane = false;
  }
  if (profane) return { ok: false, message: 'keep it friendly. try another name.' };
  return { ok: true, name };
}

/** What someone typed as a code → the stored form, or '' if it can't be one. */
function normalizeCode(raw) {
  const code = String(raw ?? '').toUpperCase().replace(/[\s-]/g, '');
  if (code.length !== CODE_LENGTH) return '';
  return [...code].every((char) => CODE_ALPHABET.includes(char)) ? code : '';
}

function makeCode(randomBytes = crypto.randomBytes) {
  const bytes = randomBytes(CODE_LENGTH);
  // 32 letters divide 256 evenly, so every letter is equally likely.
  return Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('');
}

function makeTeamId() {
  return `t_${crypto.randomBytes(8).toString('hex')}`;
}

function newMemberId() {
  return `m_${crypto.randomBytes(5).toString('hex')}`;
}

module.exports = {
  EVENT_ID,
  DEVICE_ID,
  TEAM_ID,
  STATUSES,
  PHASES,
  INTRO_LAYOUTS,
  CODE_ALPHABET,
  LIMITS,
  parseHackEvent,
  parseStatus,
  parseAnnouncement,
  parseSchedule,
  parseAwards,
  parsePhase,
  parseIntro,
  parseTeamCard,
  checkName,
  normalizeCode,
  makeCode,
  makeTeamId,
  newMemberId,
  httpsUrl,
  str,
};
