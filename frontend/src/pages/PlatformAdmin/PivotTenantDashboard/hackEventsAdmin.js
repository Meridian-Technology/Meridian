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
  { key: 'secondary', label: 'Second colour' },
  { key: 'alert', label: 'Pencils down' },
  { key: 'prompt', label: 'Question screens' },
]);
export const HACK_LIMITS = Object.freeze({ members: 4, links: 4, teamLinks: 4, tools: 8, schedule: 30, gradient: 6, facts: 4, awards: 10 });

/** The night's arc. `''` is auto: the clip works the phase out from the times. */
export const HACK_PHASES = Object.freeze([
  { value: '', label: 'Auto', hint: 'The clip works the phase out from the start, submissions-due and end times.' },
  { value: 'doors', label: 'Doors', hint: 'People are arriving, checking in and forming teams.' },
  { value: 'hacking', label: 'Hacking', hint: 'Teams are building until submissions are due.' },
  { value: 'judging', label: 'Judging', hint: 'Submissions are in and the judges are looking.' },
  { value: 'demos', label: 'Demos', hint: 'Teams are demoing on stage: set who’s on stage now.' },
  { value: 'awards', label: 'Awards', hint: 'Winners are being announced: fill in the awards first.' },
  { value: 'wrap', label: 'Wrap', hint: 'The night is over. Thanks for coming.' },
]);
export const HACK_INTRO_LAYOUTS = Object.freeze([
  { value: 'poster', label: 'Poster: the image as a poster, words under it' },
  { value: 'backdrop', label: 'Backdrop: the image behind the words, fading out' },
  { value: 'card', label: 'Card: the image on a card' },
]);
export const HACK_INTRO_IMAGE_END = Object.freeze({ min: 0.3, max: 0.95 });

const enc = encodeURIComponent;

export function hackEventPaths(eventId) {
  const base = `${HACK_EVENTS_PATH}/${enc(eventId)}`;
  return { event: base, live: `${base}/live`, image: `${base}/image`, teams: `${base}/teams`, reorder: `${base}/teams/reorder` };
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

export function blankIntro() {
  return {
    enabled: false,
    layout: 'poster',
    imageUrl: '',
    imageEnd: '',
    color: '',
    align: 'left',
    presenterName: '',
    presenterLabel: '',
    presenterLogoUrl: '',
    kicker: '',
    title: '',
    body: '',
    facts: [],
    cta: '',
    linkLabel: '',
    linkUrl: '',
  };
}

/** The stored `intro` (or null) → its part of the form. */
export function introForm(intro) {
  if (!intro || typeof intro !== 'object') return blankIntro();
  return {
    enabled: true,
    layout: HACK_INTRO_LAYOUTS.some((layout) => layout.value === intro.layout) ? intro.layout : 'poster',
    imageUrl: text(intro.imageUrl),
    imageEnd: Number.isFinite(intro.imageEnd) ? String(intro.imageEnd) : '',
    color: text(intro.color),
    align: intro.align === 'center' ? 'center' : 'left',
    presenterName: text(intro.presenter?.name),
    presenterLabel: text(intro.presenter?.label),
    presenterLogoUrl: text(intro.presenter?.logoUrl),
    kicker: text(intro.kicker),
    title: text(intro.title),
    body: text(intro.body),
    facts: (intro.facts || []).map((fact) => ({ label: text(fact.label), value: text(fact.value) })),
    cta: text(intro.cta),
    linkLabel: text(intro.link?.label),
    linkUrl: text(intro.link?.url),
  };
}

/** The form's intro → `event.intro`, or null when it's switched off. */
export function introBody(form) {
  if (!form?.enabled) return null;
  const imageEnd = trim(form.imageEnd) === '' ? null : Number(form.imageEnd);
  const presenterName = trim(form.presenterName);
  const linkLabel = trim(form.linkLabel);
  const linkUrl = trim(form.linkUrl);
  return {
    layout: form.layout,
    imageUrl: trim(form.imageUrl) || null,
    imageEnd: form.layout === 'backdrop' && Number.isFinite(imageEnd) ? imageEnd : null,
    color: trim(form.color) || null,
    align: form.align,
    presenter: presenterName
      ? { name: presenterName, label: trim(form.presenterLabel) || null, logoUrl: trim(form.presenterLogoUrl) || null }
      : null,
    kicker: trim(form.kicker) || null,
    title: trim(form.title) || null,
    body: trim(form.body) || null,
    facts: (form.facts || [])
      .map((fact) => ({ label: trim(fact.label), value: trim(fact.value) }))
      .filter((fact) => fact.label || fact.value),
    cta: trim(form.cta) || null,
    link: linkLabel || linkUrl ? { label: linkLabel, url: linkUrl } : null,
  };
}

export function blankAward(place = 1) {
  return { place: String(place), teamId: '', title: '' };
}

/** The next place nobody has yet, or 1. */
export function nextAwardPlace(awards) {
  const taken = new Set((awards || []).map((award) => Number(award.place)));
  for (let place = 1; place <= HACK_LIMITS.awards; place += 1) if (!taken.has(place)) return place;
  return 1;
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
    fonts: { title: '', mono: '' },
    copyText: '',
    features: { vote: true, schedule: true, checkIn: true, submit: true },
    votingOpen: true,
    demo: false,
    submitMode: 'demo',
    submitMessage: '',
    announcement: { text: '', tone: 'info', url: '' },
    schedule: [],
    phase: '',
    onStageTeamId: '',
    intro: blankIntro(),
    awards: [],
  };
}

/**
 * `{status, definition, announcement, schedule, awards}` (the admin's
 * event, or a pasted definition's `event` and friends) → the form.
 */
export function hackFormFromEvent({ status, definition = {}, announcement, schedule, awards } = {}) {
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
    fonts: { title: text(definition.brand?.fonts?.title), mono: text(definition.brand?.fonts?.mono) },
    copyText: copy,
    features: { ...blank.features, ...(definition.features || {}) },
    votingOpen: definition.voting?.open !== false,
    demo: definition.demo === true,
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
    phase: HACK_PHASES.some((phase) => phase.value && phase.value === definition.phase) ? definition.phase : '',
    onStageTeamId: text(definition.onStageTeamId),
    intro: introForm(definition.intro),
    awards: (awards || [])
      .map((award) => ({ place: String(award.place ?? ''), teamId: text(award.teamId), title: text(award.title) }))
      .sort((a, b) => Number(a.place) - Number(b.place)),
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
        brand: {
          wordmarkUrl: trim(form.wordmarkUrl) || null,
          coverUrl: trim(form.coverUrl) || null,
          colors,
          fonts: { title: trim(form.fonts?.title) || null, mono: trim(form.fonts?.mono) || null },
        },
        copy,
        features: { ...form.features },
        voting: { open: Boolean(form.votingOpen) },
        submit: { mode: form.submitMode, message: trim(form.submitMessage) || undefined },
        phase: form.phase || null,
        onStageTeamId: form.onStageTeamId || null,
        intro: introBody(form.intro),
        demo: Boolean(form.demo),
      },
      announcement: announcementText
        ? { text: announcementText, tone: form.announcement.tone, url: trim(form.announcement.url) || null }
        : null,
      schedule: (form.schedule || [])
        .filter((item) => trim(item.title) || item.at)
        .map((item) => ({ id: trim(item.id) || undefined, at: toIso(item.at), title: trim(item.title), detail: trim(item.detail) || null })),
      awards: (form.awards || [])
        .filter((award) => award.teamId)
        .map((award) => ({ teamId: award.teamId, place: Number(award.place), title: trim(award.title) || null }))
        .sort((a, b) => a.place - b.place),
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
      awards: parsed.awards,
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

/**
 * Teams to pick from for the stage or an award: the published ones, plus
 * any already picked that aren't (so the select shows what's stored).
 */
export function hackTeamChoices(teams, pickedIds = []) {
  const choices = (teams || []).filter((team) => team.published).map((team) => ({ id: team.id, label: team.name }));
  const shown = new Set(choices.map((choice) => choice.id));
  for (const id of pickedIds) {
    if (!id || shown.has(id)) continue;
    shown.add(id);
    const team = (teams || []).find((each) => each.id === id);
    choices.push({ id, label: team ? `${team.name} (unpublished: hidden in the clip)` : 'A deleted team' });
  }
  return choices;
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
