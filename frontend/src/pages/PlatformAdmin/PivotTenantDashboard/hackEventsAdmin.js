/**
 * Pivot admin → Hack: a Just Go Hack night and its team cards, as forms.
 * The server checks everything again (`services/justGoHack/hackDefinition`);
 * these helpers only shape it. Dates are edited in this browser's time zone
 * and sent as ISO.
 */
import { toLocalInput } from './liveEventsAdmin';

export const HACK_EVENTS_PATH = '/admin/pivot/hack-events';
export const HACK_EVENT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,47}$/;
export const HACK_STATUSES = Object.freeze([
  { value: 'draft', label: 'Draft: hidden from the clip' },
  { value: 'open', label: 'Open: live in the clip' },
  { value: 'closed', label: 'Closed: the night is over' },
]);
export const HACK_COLOR_FIELDS = Object.freeze([
  { key: 'background', label: 'Background' },
  { key: 'surface', label: 'Cards' },
  { key: 'text', label: 'Text' },
  { key: 'muted', label: 'Quiet text' },
  { key: 'accent', label: 'Accent' },
  { key: 'accentText', label: 'Text on accent' },
]);
export const HACK_LIMITS = Object.freeze({ members: 4, links: 4, teamLinks: 4, tools: 8, schedule: 30, gradient: 6 });

const enc = encodeURIComponent;

export function hackEventPaths(eventId) {
  const base = `${HACK_EVENTS_PATH}/${enc(eventId)}`;
  return { event: base, image: `${base}/image`, teams: `${base}/teams`, reorder: `${base}/teams/reorder` };
}

export function hackTeamPaths(eventId, teamId) {
  const base = `${hackEventPaths(eventId).teams}/${enc(teamId)}`;
  return { team: base, video: `${base}/video`, videoUpload: `${base}/video/upload` };
}

export function hackReportResolvePath(eventId, reportId) {
  return `${hackEventPaths(eventId).event}/reports/${enc(reportId)}/resolve`;
}

export function validateHackEventId(eventId) {
  const id = String(eventId || '').trim();
  if (!id) return 'Give the event an id. It goes in the QR code, so it can’t change later.';
  if (!HACK_EVENT_ID_PATTERN.test(id)) return 'Use lowercase letters, numbers and - only (2 to 48, starting with a letter or number).';
  return '';
}

const text = (value) => (typeof value === 'string' ? value : '');
const trim = (value) => String(value ?? '').trim();

function toIso(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function blankHackForm() {
  return {
    status: 'draft',
    title: '',
    host: '',
    tagline: '',
    venue: '',
    startsAt: '',
    endsAt: '',
    submissionsDueAt: '',
    links: [],
    wordmarkUrl: '',
    coverUrl: '',
    colors: Object.fromEntries(HACK_COLOR_FIELDS.map(({ key }) => [key, ''])),
    gradient: [],
    copyText: '',
    features: { vote: true, schedule: true, checkIn: true, submit: true },
    votingOpen: true,
    submitMode: 'demo',
    submitMessage: '',
    announcement: { text: '', tone: 'info', url: '' },
    schedule: [],
  };
}

/**
 * `{status, definition, announcement, schedule}` (the admin's event, or a
 * pasted definition's `event` and friends) → the form.
 */
export function hackFormFromEvent({ status, definition = {}, announcement, schedule } = {}) {
  const blank = blankHackForm();
  const colors = definition.brand?.colors || {};
  const copy = definition.copy && Object.keys(definition.copy).length ? JSON.stringify(definition.copy, null, 2) : '';
  return {
    ...blank,
    status: status || 'draft',
    title: text(definition.title),
    host: text(definition.host),
    tagline: text(definition.tagline),
    venue: text(definition.venue),
    startsAt: toLocalInput(definition.startsAt),
    endsAt: toLocalInput(definition.endsAt),
    submissionsDueAt: toLocalInput(definition.submissionsDueAt),
    links: (definition.links || []).map((link) => ({ label: text(link.label), url: text(link.url) })),
    wordmarkUrl: text(definition.brand?.wordmarkUrl),
    coverUrl: text(definition.brand?.coverUrl),
    colors: Object.fromEntries(HACK_COLOR_FIELDS.map(({ key }) => [key, text(colors[key])])),
    gradient: Array.isArray(colors.gradient) ? colors.gradient.map(text) : [],
    copyText: copy,
    features: { ...blank.features, ...(definition.features || {}) },
    votingOpen: definition.voting?.open !== false,
    submitMode: definition.submit?.mode === 'closed' ? 'closed' : 'demo',
    submitMessage: text(definition.submit?.message),
    announcement: announcement
      ? { text: text(announcement.text), tone: announcement.tone === 'urgent' ? 'urgent' : 'info', url: text(announcement.url) }
      : blank.announcement,
    schedule: (schedule || []).map((item) => ({
      id: text(item.id),
      at: toLocalInput(item.at),
      title: text(item.title),
      detail: text(item.detail),
    })),
  };
}

/**
 * The form → the body of `PUT /hack-events/:eventId`, or the reasons it
 * can't be sent yet: `{body}` or `{errors}`.
 */
export function hackBodyFromForm(form) {
  const errors = [];
  let copy = {};
  if (trim(form.copyText)) {
    try {
      copy = JSON.parse(form.copyText);
      if (!copy || typeof copy !== 'object' || Array.isArray(copy)) throw new Error('not an object');
    } catch (_) {
      errors.push('UI copy overrides must be a JSON object, like {"feed.empty": "nothing yet"}.');
    }
  }
  if (errors.length) return { errors };
  const colors = Object.fromEntries(HACK_COLOR_FIELDS
    .map(({ key }) => [key, trim(form.colors?.[key])])
    .filter(([, value]) => value));
  const gradient = (form.gradient || []).map(trim).filter(Boolean);
  if (gradient.length) colors.gradient = gradient;
  const announcementText = trim(form.announcement?.text);
  return {
    body: {
      status: form.status,
      event: {
        title: trim(form.title),
        host: trim(form.host) || null,
        tagline: trim(form.tagline) || null,
        venue: trim(form.venue) || null,
        startsAt: toIso(form.startsAt),
        endsAt: toIso(form.endsAt),
        submissionsDueAt: toIso(form.submissionsDueAt),
        links: (form.links || [])
          .map((link) => ({ label: trim(link.label), url: trim(link.url) }))
          .filter((link) => link.label || link.url),
        brand: { wordmarkUrl: trim(form.wordmarkUrl) || null, coverUrl: trim(form.coverUrl) || null, colors },
        copy,
        features: { ...form.features },
        voting: { open: Boolean(form.votingOpen) },
        submit: { mode: form.submitMode, message: trim(form.submitMessage) || undefined },
      },
      announcement: announcementText
        ? { text: announcementText, tone: form.announcement.tone, url: trim(form.announcement.url) || null }
        : null,
      schedule: (form.schedule || [])
        .filter((item) => trim(item.title) || item.at)
        .map((item) => ({ id: trim(item.id) || undefined, at: toIso(item.at), title: trim(item.title), detail: trim(item.detail) || null })),
    },
  };
}

/**
 * A pasted definition (the shape of `docs/just-go-hack-night-hack.example.json`)
 * → `{eventId, form}`, or `{error}`.
 */
export function hackFormFromJson(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (_) {
    return { error: 'That isn’t valid JSON.' };
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.event || typeof parsed.event !== 'object') {
    return { error: 'Paste an object with an "event" inside, like the night-hack example.' };
  }
  return {
    eventId: typeof parsed.eventId === 'string' ? parsed.eventId.trim() : '',
    form: hackFormFromEvent({
      status: parsed.status,
      definition: parsed.event,
      announcement: parsed.announcement,
      schedule: parsed.schedule,
    }),
  };
}

export function blankScheduleItem() {
  return { id: '', at: '', title: '', detail: '' };
}

/** Schedule rows in time order; rows without a time keep their place at the end. */
export function sortSchedule(items) {
  const timed = items.filter((item) => item.at).sort((a, b) => a.at.localeCompare(b.at));
  return [...timed, ...items.filter((item) => !item.at)];
}

/** What fans scan: the App Clip for a city, opening this hack night. */
export function hackClipLink({ city = 'sf', eventId }) {
  return `https://justgo.lol/clip/${enc(city)}?${new URLSearchParams({ hack: eventId }).toString()}`;
}

// --- Teams -------------------------------------------------------------------

export function blankHackTeam() {
  return { id: null, name: '', tagline: '', bio: '', location: '', members: [], links: [], toolsText: '', membersAt: null };
}

/** The admin's team → the form. */
export function hackTeamForm(team) {
  return {
    id: team.id,
    name: text(team.name),
    tagline: text(team.tagline),
    bio: text(team.bio),
    location: text(team.location),
    members: (team.members || []).map((member) => ({
      id: member.id,
      name: text(member.name),
      role: text(member.role),
      url: text(member.url),
      checkedIn: Boolean(member.checkedIn),
    })),
    links: (team.links || []).map((link) => ({ label: text(link.label), url: text(link.url) })),
    toolsText: (team.tools || []).join(', '),
    membersAt: team.membersAt || null,
  };
}

/** "Swift, Claude,  , swift" → ['Swift', 'Claude', 'swift'], 8 at most. */
export function toolsFromText(value) {
  return [...new Set(String(value || '').split(',').map((tool) => tool.trim()).filter(Boolean))].slice(0, HACK_LIMITS.tools);
}

/** The form → the body of a team POST/PUT. */
export function hackTeamBody(form) {
  return {
    name: trim(form.name),
    tagline: trim(form.tagline) || null,
    bio: trim(form.bio) || null,
    location: trim(form.location) || null,
    members: (form.members || [])
      .filter((member) => trim(member.name))
      .map((member) => ({ id: member.id || undefined, name: trim(member.name), role: trim(member.role) || null, url: trim(member.url) || null })),
    links: (form.links || [])
      .map((link) => ({ label: trim(link.label), url: trim(link.url) }))
      .filter((link) => link.label || link.url),
    tools: toolsFromText(form.toolsText),
    membersAt: form.membersAt || null,
  };
}

/** Where a team stands, in a few words: `{label, tone}`. */
export function hackTeamStatus(team) {
  if (team.published) return { label: 'Published', tone: 'ok' };
  if (!team.video) return { label: team.source === 'clip' ? 'Checked in · needs video' : 'Needs video', tone: 'warn' };
  return { label: 'Ready to publish', tone: 'info' };
}

/** "1:14" from 74.2 seconds. */
export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/** The team ids in feed order after moving one. */
export function reorderedTeamIds(teams, index, delta) {
  const target = index + delta;
  const ids = teams.map((team) => team.id);
  if (target < 0 || target >= ids.length) return ids;
  const [id] = ids.splice(index, 1);
  ids.splice(target, 0, id);
  return ids;
}
