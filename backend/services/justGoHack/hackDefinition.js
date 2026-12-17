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
const COLOR_KEYS = ['background', 'surface', 'text', 'muted', 'accent', 'accentText'];
const SUBMIT_MODES = ['demo', 'closed'];
const TONES = ['info', 'urgent'];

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

  const submit = value.submit && typeof value.submit === 'object' ? value.submit : {};
  if (submit.mode !== undefined && !SUBMIT_MODES.includes(submit.mode)) errors.push('submit.mode: "demo" or "closed"');
  const mode = SUBMIT_MODES.includes(submit.mode) ? submit.mode : 'demo';
  const features = value.features && typeof value.features === 'object' ? value.features : {};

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
  CODE_ALPHABET,
  LIMITS,
  parseHackEvent,
  parseStatus,
  parseAnnouncement,
  parseSchedule,
  parseTeamCard,
  checkName,
  normalizeCode,
  makeCode,
  makeTeamId,
  newMemberId,
  httpsUrl,
  str,
};
