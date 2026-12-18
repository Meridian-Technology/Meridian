import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { useFetch, authenticatedRequest } from '../../../hooks/useFetch';
import { useNotification } from '../../../NotificationContext';
import { PivotOpsBanner, PivotOpsPage, PivotOpsSection, PivotOpsStatus } from '../../../components/PivotOps';
import { ColorInput, Field } from './PivotLiveEventsPage';
import { moveItem } from './liveEventsAdmin';
import {
  HACK_COLOR_FIELDS,
  HACK_EVENTS_PATH,
  HACK_INTRO_IMAGE_END,
  HACK_INTRO_LAYOUTS,
  HACK_LIMITS,
  HACK_PHASES,
  HACK_STATUSES,
  blankAward,
  blankHackForm,
  blankHackTeam,
  blankScheduleItem,
  formatBytes,
  formatDuration,
  hackBodyFromForm,
  hackClipLink,
  hackEventPaths,
  hackFormFromEvent,
  hackFormFromJson,
  hackReportResolvePath,
  hackTeamBody,
  hackTeamChoices,
  hackTeamForm,
  hackTeamPaths,
  hackTeamStatus,
  nextAwardPlace,
  reorderedTeamIds,
  sortSchedule,
  validateHackEventId,
} from './hackEventsAdmin';
import { HACK_VIDEO_ACCEPT, uploadTeamVideo } from './hackVideoUpload';
import './PivotLiveEventsPage.scss';
import './PivotHackEventsPage.scss';

const NO_FETCH_CACHE = { enabled: false };
const STATUS_LABELS = { draft: 'Draft', open: 'Open', closed: 'Closed' };
const STATUS_TONES = { draft: 'info', open: 'ok', closed: 'muted' };

function requestMessage(result, fallback) {
  return result?.data?.message || result?.error || fallback;
}

function requestErrors(result, fallback) {
  return result?.data?.errors?.length ? result.data.errors : [requestMessage(result, fallback)];
}

/** An image for the event: uploaded through the live events' pipeline, or a pasted https link. */
function ImageUpload({ eventId, saved, value, onChange, label }) {
  const { addNotification } = useNotification();
  const inputRef = useRef(null);
  const [uploading, setUploading] = useState(false);

  const upload = async (file) => {
    if (!file) return;
    setUploading(true);
    const form = new FormData();
    form.append('image', file);
    const result = await authenticatedRequest(hackEventPaths(eventId).image, { method: 'POST', data: form });
    setUploading(false);
    if (!result.data?.success) {
      addNotification({ title: 'Image not uploaded', message: requestMessage(result, 'The upload failed.'), type: 'error' });
      return;
    }
    onChange(result.data.data.url);
  };

  return (
    <div className="live-image">
      <div className="live-image__preview hack-image__preview">
        {value ? <img src={value} alt="" /> : <span>no image</span>}
      </div>
      <div className="live-image__controls">
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          aria-label={`${label} file`}
          onChange={(event) => {
            upload(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
        <button type="button" className="live-button" disabled={!saved || uploading} onClick={() => inputRef.current?.click()}>
          {uploading ? 'Uploading…' : 'Upload'}
        </button>
        {value ? <button type="button" className="live-button live-button--quiet" onClick={() => onChange('')}>Remove</button> : null}
        {!saved ? <span className="live-field__hint">Save the event first to upload.</span> : null}
      </div>
    </div>
  );
}

function LinksEditor({ links, max, onChange, placeholder = 'demo' }) {
  const set = (index, patch) => onChange(links.map((link, i) => (i === index ? { ...link, ...patch } : link)));
  return (
    <div className="hack-rows">
      {links.map((link, index) => (
        <div className="hack-row hack-row--link" key={index}>
          <input value={link.label} maxLength={24} placeholder={placeholder} aria-label="Link label" onChange={(e) => set(index, { label: e.target.value })} />
          <input value={link.url} maxLength={2048} placeholder="https://…" aria-label="Link URL" onChange={(e) => set(index, { url: e.target.value })} />
          <button type="button" className="live-button live-button--quiet" onClick={() => onChange(links.filter((_, i) => i !== index))}>Remove</button>
        </div>
      ))}
      {links.length < max ? (
        <button type="button" className="live-button" onClick={() => onChange([...links, { label: '', url: '' }])}>Add a link</button>
      ) : null}
    </div>
  );
}

function ShareSection({ eventId, status, cities }) {
  const { addNotification } = useNotification();
  const [city, setCity] = useState(cities.includes('sf') ? 'sf' : cities[0] || 'sf');
  const qrRef = useRef(null);
  const link = hackClipLink({ city, eventId });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      addNotification({ title: 'Clip link copied', type: 'success' });
    } catch (_) {
      addNotification({ title: 'Couldn’t copy', message: link, type: 'error' });
    }
  };

  const downloadQr = () => {
    const svg = qrRef.current?.querySelector('svg');
    if (!svg) return;
    const blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${eventId}-qr.svg`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <PivotOpsSection
      title="Share"
      description={status === 'open' ? 'The QR goes on screens and tables at the venue.' : 'The clip shows this event only while it’s open.'}
    >
      <div className="live-share">
        <div className="live-share__qr" ref={qrRef}>
          <QRCodeSVG value={link} size={176} level="Q" marginSize={2} />
        </div>
        <div className="live-share__links">
          <Field label="City" hint="The App Clip opens for this city">
            <select value={city} onChange={(e) => setCity(e.target.value)}>
              {(cities.length ? cities : ['sf']).map((key) => <option key={key} value={key}>{key}</option>)}
            </select>
          </Field>
          <div className="live-link">
            <span className="live-field__label">Clip link</span>
            <code>{link}</code>
            <div className="live-link__actions">
              <button type="button" className="live-button" onClick={copy}>Copy</button>
              <button type="button" className="live-button" onClick={downloadQr}>Download QR (SVG)</button>
            </div>
          </div>
        </div>
      </div>
    </PivotOpsSection>
  );
}

function ScheduleEditor({ items, onChange }) {
  const set = (index, patch) => onChange(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  return (
    <div className="hack-rows">
      {items.map((item, index) => (
        <div className="hack-row hack-row--schedule" key={item.id || `new-${index}`}>
          <input type="datetime-local" value={item.at} aria-label="Time" onChange={(e) => set(index, { at: e.target.value })} />
          <input value={item.title} maxLength={60} placeholder="submissions due" aria-label="What" onChange={(e) => set(index, { title: e.target.value })} />
          <input value={item.detail} maxLength={140} placeholder="Optional detail" aria-label="Detail" onChange={(e) => set(index, { detail: e.target.value })} />
          <button type="button" className="live-button live-button--quiet" onClick={() => onChange(items.filter((_, i) => i !== index))}>Remove</button>
        </div>
      ))}
      <div className="hack-row__actions">
        {items.length < HACK_LIMITS.schedule ? (
          <button type="button" className="live-button" onClick={() => onChange([...items, blankScheduleItem()])}>Add a time</button>
        ) : null}
        {items.length > 1 ? <button type="button" className="live-button live-button--quiet" onClick={() => onChange(sortSchedule(items))}>Sort by time</button> : null}
      </div>
    </div>
  );
}

/**
 * The two things an organizer flips during the night: the phase and who's
 * on stage. Each change saves straight away (just those two fields), so it
 * doesn't wait on, or send, other edits in the form.
 */
function LiveSection({ eventId, phase, onStageTeamId, teams, onLive }) {
  const { addNotification } = useNotification();
  const [saving, setSaving] = useState('');
  const current = HACK_PHASES.find((each) => each.value === phase) || HACK_PHASES[0];
  const choices = hackTeamChoices(teams, [onStageTeamId]);

  const send = async (field, patch) => {
    setSaving(field);
    const result = await authenticatedRequest(hackEventPaths(eventId).live, { method: 'PUT', data: patch });
    setSaving('');
    if (!result.data?.success) {
      addNotification({ title: field === 'phase' ? 'Phase not changed' : 'Stage not changed', message: requestMessage(result, 'Try again.'), type: 'error' });
      return;
    }
    onLive(result.data.data);
  };

  return (
    <PivotOpsSection
      title="Live now"
      description="Changes here go out as soon as you pick them; the clip follows within a few seconds. No need to save the event."
    >
      <div className="live-grid">
        <Field label="Phase" hint={current.hint}>
          <select value={phase} disabled={Boolean(saving)} onChange={(e) => send('phase', { phase: e.target.value || null })}>
            {HACK_PHASES.map((each) => <option key={each.value || 'auto'} value={each.value}>{each.label}</option>)}
          </select>
        </Field>
        <Field label="On stage now" hint={choices.length ? 'The team demoing right now' : 'Publish a team to put it on stage'}>
          <select value={onStageTeamId} disabled={Boolean(saving)} onChange={(e) => send('stage', { onStageTeamId: e.target.value || null })}>
            <option value="">Nobody</option>
            {choices.map((choice) => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
          </select>
        </Field>
      </div>
      {saving ? <p className="live-muted" role="status">Saving…</p> : null}
    </PivotOpsSection>
  );
}

/** The poster intro: what the clip shows first, before onboarding. */
function IntroEditor({ eventId, saved, intro, onChange }) {
  const set = (patch) => onChange({ ...intro, ...patch });
  const setFact = (index, patch) => set({ facts: intro.facts.map((fact, i) => (i === index ? { ...fact, ...patch } : fact)) });
  return (
    <>
      <label className="live-check hack-intro__toggle">
        <input type="checkbox" checked={intro.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        <span>Show a poster intro</span>
      </label>
      {intro.enabled ? (
        <div className="live-grid">
          <Field label="Layout">
            <select value={intro.layout} onChange={(e) => set({ layout: e.target.value })}>
              {HACK_INTRO_LAYOUTS.map((layout) => <option key={layout.value} value={layout.value}>{layout.label}</option>)}
            </select>
          </Field>
          <Field label="Align">
            <select value={intro.align} onChange={(e) => set({ align: e.target.value })}>
              <option value="left">Left</option>
              <option value="center">Centre</option>
            </select>
          </Field>
          <Field label="Image" wide>
            <ImageUpload eventId={eventId} saved={saved} value={intro.imageUrl} label="Intro image" onChange={(imageUrl) => set({ imageUrl })} />
          </Field>
          {intro.layout === 'backdrop' ? (
            <Field label="Image fades out at" hint={`How far down the screen the image ends, ${HACK_INTRO_IMAGE_END.min} to ${HACK_INTRO_IMAGE_END.max}. Empty: the clip decides.`}>
              <input
                type="number"
                min={HACK_INTRO_IMAGE_END.min}
                max={HACK_INTRO_IMAGE_END.max}
                step="0.01"
                value={intro.imageEnd}
                placeholder="0.62"
                onChange={(e) => set({ imageEnd: e.target.value })}
              />
            </Field>
          ) : null}
          <Field label="Background"><ColorInput value={intro.color} onChange={(color) => set({ color })} /></Field>
          <Field label="Presenter" hint="Optional. Leave empty for no presenter line">
            <input value={intro.presenterName} maxLength={60} placeholder="founders, inc." onChange={(e) => set({ presenterName: e.target.value })} />
          </Field>
          <Field label="Presenter line" hint="{name} is replaced with the presenter">
            <input value={intro.presenterLabel} maxLength={40} placeholder="{name} presents" onChange={(e) => set({ presenterLabel: e.target.value })} />
          </Field>
          <Field label="Presenter logo" wide>
            <ImageUpload eventId={eventId} saved={saved} value={intro.presenterLogoUrl} label="Presenter logo" onChange={(presenterLogoUrl) => set({ presenterLogoUrl })} />
          </Field>
          <Field label="Kicker" hint="Small line above the title">
            <input value={intro.kicker} maxLength={60} onChange={(e) => set({ kicker: e.target.value })} />
          </Field>
          <Field label="Intro title"><input value={intro.title} maxLength={60} placeholder="night hack" onChange={(e) => set({ title: e.target.value })} /></Field>
          <Field label="Body" wide>
            <textarea rows={2} value={intro.body} maxLength={200} placeholder="come make something you want to show off." onChange={(e) => set({ body: e.target.value })} />
          </Field>
          <div className="live-field live-field--wide">
            <span className="live-field__label">Facts ({intro.facts.length}/{HACK_LIMITS.facts})</span>
            <div className="hack-rows">
              {intro.facts.map((fact, index) => (
                <div className="hack-row hack-row--link" key={index}>
                  <input value={fact.label} maxLength={16} placeholder="when" aria-label="Fact label" onChange={(e) => setFact(index, { label: e.target.value })} />
                  <input value={fact.value} maxLength={80} placeholder="thu oct 30 · check-in 4pm" aria-label="Fact" onChange={(e) => setFact(index, { value: e.target.value })} />
                  <button type="button" className="live-button live-button--quiet" onClick={() => set({ facts: intro.facts.filter((_, i) => i !== index) })}>Remove</button>
                </div>
              ))}
              {intro.facts.length < HACK_LIMITS.facts ? (
                <button type="button" className="live-button" onClick={() => set({ facts: [...intro.facts, { label: '', value: '' }] })}>Add a fact</button>
              ) : null}
            </div>
          </div>
          <Field label="Button" hint="The intro’s call to action"><input value={intro.cta} maxLength={24} placeholder="step in" onChange={(e) => set({ cta: e.target.value })} /></Field>
          <div className="live-field">
            <span className="live-field__label">Link</span>
            <div className="hack-row hack-row--intro-link">
              <input value={intro.linkLabel} maxLength={24} placeholder="luma" aria-label="Intro link label" onChange={(e) => set({ linkLabel: e.target.value })} />
              <input value={intro.linkUrl} maxLength={2048} placeholder="https://…" aria-label="Intro link URL" onChange={(e) => set({ linkUrl: e.target.value })} />
            </div>
            <span className="live-field__hint">Optional</span>
          </div>
        </div>
      ) : null}
    </>
  );
}

/** Award rows: a place, a team and an optional title. */
function AwardsEditor({ awards, teams, onChange }) {
  const set = (index, patch) => onChange(awards.map((award, i) => (i === index ? { ...award, ...patch } : award)));
  const choices = hackTeamChoices(teams, awards.map((award) => award.teamId));
  return (
    <div className="hack-rows">
      {awards.map((award, index) => (
        <div className="hack-row hack-row--award" key={index}>
          <select value={award.place} aria-label="Place" onChange={(e) => set(index, { place: e.target.value })}>
            {Array.from({ length: HACK_LIMITS.awards }, (_, i) => String(i + 1)).map((place) => <option key={place} value={place}>{place}</option>)}
          </select>
          <select value={award.teamId} aria-label="Team" onChange={(e) => set(index, { teamId: e.target.value })}>
            <option value="">Pick a team</option>
            {choices.map((choice) => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
          </select>
          <input value={award.title} maxLength={40} placeholder="first place (optional)" aria-label="Award title" onChange={(e) => set(index, { title: e.target.value })} />
          <button type="button" className="live-button live-button--quiet" onClick={() => onChange(awards.filter((_, i) => i !== index))}>Remove</button>
        </div>
      ))}
      {awards.length < HACK_LIMITS.awards ? (
        <button type="button" className="live-button" onClick={() => onChange([...awards, blankAward(nextAwardPlace(awards))])}>Add an award</button>
      ) : null}
    </div>
  );
}

/** A team's demo video: preview, upload (with progress) and removal. */
function VideoField({ eventId, team, onTeam }) {
  const { addNotification } = useNotification();
  const inputRef = useRef(null);
  const [stage, setStage] = useState('');
  const [progress, setProgress] = useState(0);
  const busy = Boolean(stage);
  const { video } = team;

  const upload = async (file) => {
    if (!file) return;
    setProgress(0);
    try {
      const { team: next, warning } = await uploadTeamVideo({
        eventId,
        teamId: team.id,
        file,
        request: authenticatedRequest,
        onStage: setStage,
        onProgress: setProgress,
      });
      onTeam(next);
      addNotification({ title: 'Video attached', message: warning || 'Publish the team to show it in the clip.', type: warning ? 'warning' : 'success' });
    } catch (error) {
      addNotification({ title: 'Video not uploaded', message: error.message, type: 'error' });
    } finally {
      setStage('');
    }
  };

  const remove = async () => {
    if (!window.confirm(`Remove ${team.name}’s video? The team is unpublished until it has another.`)) return;
    const result = await authenticatedRequest(hackTeamPaths(eventId, team.id).video, { method: 'DELETE' });
    if (!result.data?.success) {
      addNotification({ title: 'Video not removed', message: requestMessage(result, 'Try again.'), type: 'error' });
      return;
    }
    onTeam(result.data.data.team);
  };

  return (
    <div className="hack-video">
      <div className="hack-video__preview">
        {video ? <video src={video.url} poster={video.posterUrl || undefined} controls preload="none" playsInline /> : <span>no video</span>}
      </div>
      <div className="hack-video__side">
        {video ? (
          <span className="live-field__hint">
            {[video.width && video.height ? `${video.width}×${video.height}` : '', formatDuration(video.durationSec), formatBytes(video.bytes)].filter(Boolean).join(' · ')}
            {video.width && video.height && video.width > video.height ? ' · landscape: portrait fills the clip better' : ''}
          </span>
        ) : (
          <span className="live-field__hint">MP4 or MOV, H.264 or HEVC, 250 MB at most. Portrait plays best.</span>
        )}
        <input
          ref={inputRef}
          type="file"
          accept={HACK_VIDEO_ACCEPT}
          hidden
          aria-label="Video file"
          onChange={(event) => {
            upload(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
        <div className="live-image__controls">
          <button type="button" className="live-button" disabled={busy} onClick={() => inputRef.current?.click()}>
            {video ? 'Replace video' : 'Upload video'}
          </button>
          {video && !busy ? <button type="button" className="live-button live-button--quiet" onClick={remove}>Remove video</button> : null}
        </div>
        {busy ? (
          <div className="hack-progress" role="status">
            <span>{stage}{stage.startsWith('Uploading the video') ? ` ${Math.round(progress * 100)}%` : ''}</span>
            <progress max="1" value={stage.startsWith('Uploading the video') ? progress : undefined} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function TeamEditor({ eventId, team, onSaved, onCancel, onTeam, reloadTeam }) {
  const [form, setForm] = useState(() => (team ? hackTeamForm(team) : blankHackTeam()));
  const [errors, setErrors] = useState([]);
  const [saving, setSaving] = useState(false);
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const setMember = (index, patch) => set({ members: form.members.map((member, i) => (i === index ? { ...member, ...patch } : member)) });

  const save = async () => {
    if (!form.name.trim()) {
      setErrors(['Give the team a name.']);
      return;
    }
    setSaving(true);
    const isNew = !form.id;
    const result = await authenticatedRequest(isNew ? hackEventPaths(eventId).teams : hackTeamPaths(eventId, form.id).team, {
      method: isNew ? 'POST' : 'PUT',
      data: hackTeamBody(form),
    });
    setSaving(false);
    if (result.data?.code === 'HACK_TEAM_CHANGED') {
      // Keep the edits; take the members as they are now.
      const fresh = await reloadTeam(form.id);
      if (fresh) {
        const { members, membersAt } = hackTeamForm(fresh);
        setForm((current) => ({ ...current, members, membersAt }));
      }
      setErrors(['Someone joined or left this team from the clip. Members are reloaded: check them and save again.']);
      return;
    }
    if (!result.data?.success) {
      setErrors(requestErrors(result, 'The team wasn’t saved.'));
      return;
    }
    setErrors([]);
    setForm(hackTeamForm(result.data.data.team));
    onSaved(result.data.data.team, isNew);
  };

  const heading = form.id ? `Edit ${team?.name || 'team'}` : 'New team';
  return (
    <div className="live-match hack-team-editor" role="group" aria-label={heading}>
      <div className="live-match__head">
        <h3>{heading}</h3>
        {team?.code ? <span className="hack-code" title="Teammates type this in the clip to join">code {team.code}</span> : null}
      </div>
      <div className="live-grid">
        <Field label="Team name"><input value={form.name} maxLength={40} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Tagline" hint="One line under the name"><input value={form.tagline} maxLength={90} onChange={(e) => set({ tagline: e.target.value })} /></Field>
        <Field label="Location" hint="A city, or table 12"><input value={form.location} maxLength={60} onChange={(e) => set({ location: e.target.value })} /></Field>
        <Field label="Bio" wide><textarea rows={3} value={form.bio} maxLength={600} onChange={(e) => set({ bio: e.target.value })} /></Field>
        <Field label="Tools" hint="Comma-separated, 8 at most: Swift, Claude, Supabase" wide>
          <input value={form.toolsText} onChange={(e) => set({ toolsText: e.target.value })} />
        </Field>
      </div>

      <div className="live-field">
        <span className="live-field__label">Members ({form.members.length}/{HACK_LIMITS.members})</span>
        <div className="hack-rows">
          {form.members.map((member, index) => (
            <div className="hack-row hack-row--member" key={member.id || `new-${index}`}>
              <input value={member.name} maxLength={32} placeholder="Name" aria-label="Member name" onChange={(e) => setMember(index, { name: e.target.value })} />
              <input value={member.role} maxLength={32} placeholder="Role" aria-label="Member role" onChange={(e) => setMember(index, { role: e.target.value })} />
              <input value={member.url} maxLength={2048} placeholder="https://…" aria-label="Member link" onChange={(e) => setMember(index, { url: e.target.value })} />
              {member.checkedIn ? <PivotOpsStatus tone="info">From the clip</PivotOpsStatus> : <span />}
              <button type="button" className="live-button live-button--quiet" onClick={() => set({ members: form.members.filter((_, i) => i !== index) })}>Remove</button>
            </div>
          ))}
          {form.members.length < HACK_LIMITS.members ? (
            <button type="button" className="live-button" onClick={() => set({ members: [...form.members, { id: null, name: '', role: '', url: '', checkedIn: false }] })}>
              Add a member
            </button>
          ) : null}
        </div>
      </div>

      <div className="live-field">
        <span className="live-field__label">Links</span>
        <LinksEditor links={form.links} max={HACK_LIMITS.teamLinks} onChange={(links) => set({ links })} />
      </div>

      <div className="live-field">
        <span className="live-field__label">Demo video</span>
        {team ? <VideoField eventId={eventId} team={team} onTeam={onTeam} /> : <span className="live-field__hint">Save the team first to add its video.</span>}
      </div>

      {errors.length ? (
        <PivotOpsBanner tone="danger" title="Not saved">
          <ul>{errors.map((error) => <li key={error}>{error}</li>)}</ul>
        </PivotOpsBanner>
      ) : null}
      <div className="live-savebar__row">
        <button type="button" className="live-button live-button--quiet" onClick={onCancel}>Close</button>
        <button type="button" className="live-button live-button--primary" disabled={saving} onClick={save}>
          {saving ? 'Saving…' : form.id ? 'Save team' : 'Create team'}
        </button>
      </div>
    </div>
  );
}

function TeamsSection({ eventId, detail, onDetail, reload }) {
  const { addNotification } = useNotification();
  const [editing, setEditing] = useState(null);
  const teams = detail.teams;
  const { totals } = detail;

  const replaceTeam = (team) => onDetail({ ...detail, teams: teams.map((each) => (each.id === team.id ? team : each)) });

  const run = async (url, options, failTitle) => {
    const result = await authenticatedRequest(url, options);
    if (!result.data?.success) {
      addNotification({ title: failTitle, message: requestMessage(result, 'Try again.'), type: 'error' });
      return null;
    }
    return result.data.data;
  };

  const move = async (index, delta) => {
    const data = await run(hackEventPaths(eventId).reorder, { method: 'POST', data: { teamIds: reorderedTeamIds(teams, index, delta) } }, 'Not moved');
    if (data) onDetail(data);
  };

  const togglePublished = async (team) => {
    const data = await run(hackTeamPaths(eventId, team.id).team, { method: 'PUT', data: { published: !team.published } }, team.published ? 'Not unpublished' : 'Not published');
    if (data) reload();
  };

  const remove = async (team) => {
    if (!window.confirm(`Delete ${team.name}? Its card, video and votes go too. This can’t be undone.`)) return;
    const data = await run(hackTeamPaths(eventId, team.id).team, { method: 'DELETE' }, 'Not deleted');
    if (data) {
      if (editing === team.id) setEditing(null);
      reload();
    }
  };

  const reloadTeam = async (teamId) => {
    const fresh = await reload();
    return fresh?.teams?.find((team) => team.id === teamId) || null;
  };

  const editor = (team) => (
    <TeamEditor
      key={team?.id || 'new'}
      eventId={eventId}
      team={team}
      onCancel={() => setEditing(null)}
      onTeam={replaceTeam}
      reloadTeam={reloadTeam}
      onSaved={(saved, isNew) => {
        addNotification({ title: isNew ? 'Team created' : 'Team saved', type: 'success' });
        setEditing(isNew ? saved.id : editing);
        reload();
      }}
    />
  );

  return (
    <PivotOpsSection
      title="Teams"
      description="In feed order. The clip shows published teams only, and a team needs a video to publish. Teams that check in from the clip appear here unpublished, with their code."
      actions={(
        <>
          <button type="button" className="live-button" onClick={reload}>Refresh</button>
          <button type="button" className="live-button live-button--primary" onClick={() => setEditing('new')}>Add a team</button>
        </>
      )}
    >
      <p className="live-muted hack-totals">
        {totals.teams} teams · {totals.published} published · {totals.votes} votes from {totals.voters} phones
        {totals.openReports ? ` · ${totals.openReports} open reports` : ''}
      </p>
      {editing === 'new' ? editor(null) : null}
      {!teams.length ? <p className="live-muted">No teams yet.</p> : null}
      <div className="hack-teams">
        {teams.map((team, index) => {
          const status = hackTeamStatus(team);
          return (
            <React.Fragment key={team.id}>
              <div className={`hack-team${editing === team.id ? ' is-editing' : ''}`}>
                <div className="hack-team__poster">
                  {team.video?.posterUrl ? <img src={team.video.posterUrl} alt="" /> : <span>{team.video ? 'video' : 'no video'}</span>}
                </div>
                <div className="hack-team__copy">
                  <span className="live-list__title">{team.name}</span>
                  <span className="live-list__meta">
                    code {team.code} · {team.members.length} {team.members.length === 1 ? 'member' : 'members'} · {team.votes} {team.votes === 1 ? 'vote' : 'votes'}
                    {team.video?.durationSec ? ` · ${formatDuration(team.video.durationSec)}` : ''}
                    {team.openReports ? ` · ${team.openReports} reported` : ''}
                  </span>
                  <PivotOpsStatus tone={status.tone}>{status.label}</PivotOpsStatus>
                </div>
                <div className="hack-team__actions">
                  <button type="button" className="live-button live-button--quiet" disabled={index === 0} onClick={() => move(index, -1)} aria-label={`Move ${team.name} up`}>Up</button>
                  <button type="button" className="live-button live-button--quiet" disabled={index === teams.length - 1} onClick={() => move(index, 1)} aria-label={`Move ${team.name} down`}>Down</button>
                  <button type="button" className="live-button" onClick={() => setEditing(editing === team.id ? null : team.id)}>
                    {editing === team.id ? 'Close' : 'Edit'}
                  </button>
                  <button type="button" className="live-button" disabled={!team.published && !team.video} onClick={() => togglePublished(team)}>
                    {team.published ? 'Unpublish' : 'Publish'}
                  </button>
                  <button type="button" className="live-button live-button--quiet hack-danger" onClick={() => remove(team)}>Delete</button>
                </div>
              </div>
              {editing === team.id ? editor(team) : null}
            </React.Fragment>
          );
        })}
      </div>
    </PivotOpsSection>
  );
}

function ReportsSection({ eventId, reports, reload }) {
  const { addNotification } = useNotification();
  const resolve = async (report) => {
    const result = await authenticatedRequest(hackReportResolvePath(eventId, report.id), { method: 'POST' });
    if (!result.data?.success) {
      addNotification({ title: 'Not resolved', message: requestMessage(result, 'Try again.'), type: 'error' });
      return;
    }
    reload();
  };
  return (
    <PivotOpsSection title="Reports" description="What people flagged from the clip. Unpublish or edit the team if it needs it, then resolve the report.">
      {!reports.length ? <p className="live-muted">No open reports.</p> : null}
      <div className="live-list">
        {reports.map((report) => (
          <div className="hack-report" key={report.id}>
            <div>
              <span className="live-list__title">{report.teamName || 'A deleted team'}</span>
              <p className="hack-report__reason">{report.reason}</p>
              <span className="live-list__meta">{new Date(report.createdAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span>
            </div>
            <button type="button" className="live-button" onClick={() => resolve(report)}>Resolve</button>
          </div>
        ))}
      </div>
    </PivotOpsSection>
  );
}

function PivotHackEventsPage({ tenants = [] }) {
  const { addNotification } = useNotification();
  const { data, loading, refetch } = useFetch(HACK_EVENTS_PATH, { cache: NO_FETCH_CACHE });
  const events = data?.success ? data.data?.events || [] : [];
  const cities = useMemo(() => tenants.map((tenant) => tenant.tenantKey).filter(Boolean), [tenants]);

  /** `{eventId, isNew, form}` while editing; `detail` is the saved event's teams, reports and totals. */
  const [draft, setDraft] = useState(null);
  const [detail, setDetail] = useState(null);
  const [errors, setErrors] = useState([]);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pasted, setPasted] = useState('');

  const loadDetail = useCallback(async (eventId) => {
    const result = await authenticatedRequest(hackEventPaths(eventId).event);
    if (!result.data?.success) {
      addNotification({ title: 'Couldn’t load the event', message: requestMessage(result, 'Try again.'), type: 'error' });
      return null;
    }
    setDetail(result.data.data);
    return result.data.data;
  }, [addNotification]);

  const openEvent = async (eventId) => {
    const loaded = await loadDetail(eventId);
    if (!loaded) return;
    setDraft({ eventId, isNew: false, form: hackFormFromEvent(loaded.event) });
    setErrors([]);
    setDirty(false);
  };

  const startNew = () => {
    setDraft({ eventId: '', isNew: true, form: blankHackForm() });
    setDetail(null);
    setErrors([]);
    setDirty(false);
  };

  const update = (patch) => {
    setDraft((current) => ({ ...current, ...patch }));
    setDirty(true);
  };
  const updateForm = (patch) => update({ form: { ...draft.form, ...patch } });

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const applyPasted = () => {
    const result = hackFormFromJson(pasted);
    if (result.error) {
      setErrors([result.error]);
      return;
    }
    update({ form: result.form, ...(draft.isNew && result.eventId ? { eventId: result.eventId } : {}) });
    setErrors([]);
    setPasted('');
    addNotification({ title: 'Form filled', message: 'Check it, then save.', type: 'success' });
  };

  const save = async () => {
    const idError = draft.isNew ? validateHackEventId(draft.eventId) : '';
    if (idError) {
      setErrors([idError]);
      return;
    }
    const { body, errors: formErrors } = hackBodyFromForm(draft.form);
    if (formErrors) {
      setErrors(formErrors);
      return;
    }
    setSaving(true);
    const eventId = draft.eventId.trim();
    const result = await authenticatedRequest(hackEventPaths(eventId).event, { method: 'PUT', data: { ...body, create: draft.isNew } });
    setSaving(false);
    if (!result.data?.success) {
      setErrors(requestErrors(result, 'The event wasn’t saved.'));
      return;
    }
    setDetail(result.data.data);
    setDraft({ eventId, isNew: false, form: hackFormFromEvent(result.data.data.event) });
    setErrors([]);
    setDirty(false);
    refetch();
    addNotification({ title: draft.isNew ? 'Event created' : 'Saved', message: 'The clip picks up the change within a few seconds.', type: 'success' });
  };

  /** A live change saved: take the two fields it changed, and keep any other edits in the form. */
  const applyLive = (next) => {
    setDetail(next);
    const live = hackFormFromEvent(next.event);
    setDraft((current) => ({ ...current, form: { ...current.form, phase: live.phase, onStageTeamId: live.onStageTeamId } }));
  };

  const form = draft?.form;
  const saved = Boolean(draft && !draft.isNew);
  const setColor = (key, value) => updateForm({ colors: { ...form.colors, [key]: value } });

  return (
    <PivotOpsPage
      title="Hack"
      subtitle="Hackathon nights in the App Clip: a feed of team demo videos, votes, the schedule and team check-in."
      actions={<button type="button" className="live-button live-button--primary" onClick={startNew}>New event</button>}
      className="live-events hack-events"
    >
      <PivotOpsSection title="Events">
        {loading && !events.length ? <p className="live-muted">Loading…</p> : null}
        {!loading && !events.length ? <p className="live-muted">No hack events yet. Start one with “New event”.</p> : null}
        <div className="live-list">
          {events.map((event) => (
            <button
              type="button"
              key={event.eventId}
              className={`live-list__row${draft?.eventId === event.eventId ? ' is-selected' : ''}`}
              onClick={() => (dirty && !window.confirm('Discard unsaved changes?') ? null : openEvent(event.eventId))}
            >
              <span className="live-list__title">{event.title}</span>
              <span className="live-list__meta">
                {event.eventId} · {event.teams} teams · {event.published} published · {event.votes} votes
                {event.openReports ? ` · ${event.openReports} open reports` : ''}
              </span>
              <PivotOpsStatus tone={STATUS_TONES[event.status] || 'muted'}>{STATUS_LABELS[event.status] || event.status}</PivotOpsStatus>
            </button>
          ))}
        </div>
      </PivotOpsSection>

      {draft ? (
        <>
          {saved ? <ShareSection key={draft.eventId} eventId={draft.eventId} status={form.status} cities={cities} /> : null}
          {saved && detail ? (
            <>
              <LiveSection
                eventId={draft.eventId}
                phase={form.phase}
                onStageTeamId={form.onStageTeamId}
                teams={detail.teams}
                onLive={applyLive}
              />
              <TeamsSection eventId={draft.eventId} detail={detail} onDetail={setDetail} reload={() => loadDetail(draft.eventId)} />
              <ReportsSection eventId={draft.eventId} reports={detail.reports} reload={() => loadDetail(draft.eventId)} />
            </>
          ) : null}

          <PivotOpsSection title={draft.isNew ? 'New event' : 'Event settings'}>
            <div className="live-grid">
              <Field label="Event id" hint={draft.isNew ? 'Goes in the QR code and can’t change. e.g. night-hack' : 'Fixed: it’s in the QR code.'}>
                <input value={draft.eventId} disabled={!draft.isNew} maxLength={48} onChange={(e) => update({ eventId: e.target.value.trim().toLowerCase() })} />
              </Field>
              <Field label="Status">
                <select value={form.status} onChange={(e) => updateForm({ status: e.target.value })}>
                  {HACK_STATUSES.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}
                </select>
              </Field>
              <Field label="Title"><input value={form.title} maxLength={80} placeholder="Night Hack" onChange={(e) => updateForm({ title: e.target.value })} /></Field>
              <Field label="Host"><input value={form.host} maxLength={60} placeholder="Founders, Inc." onChange={(e) => updateForm({ host: e.target.value })} /></Field>
              <Field label="Tagline" wide><input value={form.tagline} maxLength={140} onChange={(e) => updateForm({ tagline: e.target.value })} /></Field>
              <Field label="Venue"><input value={form.venue} maxLength={80} placeholder="Fort Mason, San Francisco" onChange={(e) => updateForm({ venue: e.target.value })} /></Field>
              <Field label="Starts" hint="In your time zone"><input type="datetime-local" value={form.startsAt} onChange={(e) => updateForm({ startsAt: e.target.value })} /></Field>
              <Field label="Ends"><input type="datetime-local" value={form.endsAt} onChange={(e) => updateForm({ endsAt: e.target.value })} /></Field>
              <Field label="Submissions due"><input type="datetime-local" value={form.submissionsDueAt} onChange={(e) => updateForm({ submissionsDueAt: e.target.value })} /></Field>
              <div className="live-field live-field--wide">
                <span className="live-field__label">Links</span>
                <LinksEditor links={form.links} max={HACK_LIMITS.links} placeholder="luma" onChange={(links) => updateForm({ links })} />
              </div>
            </div>
          </PivotOpsSection>

          <PivotOpsSection title="In the clip" description="What people can do. Closing voting keeps the counts on screen but refuses new votes.">
            <div className="hack-checks">
              <label className="live-check"><input type="checkbox" checked={form.demo} onChange={(e) => updateForm({ demo: e.target.checked })} /><span>Demo night: each phone plays the whole night in ~2 minutes, saves nothing</span></label>
              <label className="live-check"><input type="checkbox" checked={form.votingOpen} onChange={(e) => updateForm({ votingOpen: e.target.checked })} /><span>Voting is open</span></label>
              <label className="live-check"><input type="checkbox" checked={form.features.vote} onChange={(e) => updateForm({ features: { ...form.features, vote: e.target.checked } })} /><span>Show voting</span></label>
              <label className="live-check"><input type="checkbox" checked={form.features.schedule} onChange={(e) => updateForm({ features: { ...form.features, schedule: e.target.checked } })} /><span>Show the schedule</span></label>
              <label className="live-check"><input type="checkbox" checked={form.features.checkIn} onChange={(e) => updateForm({ features: { ...form.features, checkIn: e.target.checked } })} /><span>Team check-in with codes</span></label>
              <label className="live-check"><input type="checkbox" checked={form.features.submit} onChange={(e) => updateForm({ features: { ...form.features, submit: e.target.checked } })} /><span>Show the submit flow</span></label>
            </div>
            <div className="live-grid">
              <Field label="Submit flow">
                <select value={form.submitMode} onChange={(e) => updateForm({ submitMode: e.target.value })}>
                  <option value="demo">Demo: walks through it, uploads nothing</option>
                  <option value="closed">Closed</option>
                </select>
              </Field>
              <Field label="Submit message" hint="Shown at the end of the demo, or on the closed screen" wide>
                <input value={form.submitMessage} maxLength={200} placeholder="demo preview: uploads are off here. organizers add team videos." onChange={(e) => updateForm({ submitMessage: e.target.value })} />
              </Field>
            </div>
          </PivotOpsSection>

          <PivotOpsSection title="Look" description="Every colour is optional; the clip has defaults. Use white-on-transparent art for the wordmark.">
            <div className="live-grid">
              <Field label="Wordmark" wide>
                <ImageUpload eventId={draft.eventId} saved={saved} value={form.wordmarkUrl} label="Wordmark" onChange={(wordmarkUrl) => updateForm({ wordmarkUrl })} />
              </Field>
              <Field label="Cover" wide>
                <ImageUpload eventId={draft.eventId} saved={saved} value={form.coverUrl} label="Cover" onChange={(coverUrl) => updateForm({ coverUrl })} />
              </Field>
              {HACK_COLOR_FIELDS.map(({ key, label }) => (
                <Field key={key} label={label}><ColorInput value={form.colors[key]} onChange={(value) => setColor(key, value)} /></Field>
              ))}
              <Field label="Headline font (.otf/.ttf url)" wide>
                <input value={form.fonts.title} placeholder="https://…/ApfelGrotezk-Regular.otf" onChange={(e) => updateForm({ fonts: { ...form.fonts, title: e.target.value } })} />
              </Field>
              <Field label="Label font, mono (.otf/.ttf url)" wide>
                <input value={form.fonts.mono} placeholder="https://…/FragmentMono-Regular.ttf" onChange={(e) => updateForm({ fonts: { ...form.fonts, mono: e.target.value } })} />
              </Field>
              <div className="live-field live-field--wide">
                <span className="live-field__label">Gradient ({form.gradient.length}/{HACK_LIMITS.gradient}, 2 at least)</span>
                <div className="hack-gradient" style={form.gradient.length > 1 ? { background: `linear-gradient(90deg, ${form.gradient.join(', ')})` } : undefined} />
                <div className="hack-swatches">
                  {form.gradient.map((color, index) => (
                    <span className="hack-swatch" key={index}>
                      <ColorInput value={color} onChange={(value) => updateForm({ gradient: form.gradient.map((each, i) => (i === index ? value : each)) })} />
                      <button type="button" className="live-button live-button--quiet" disabled={index === 0} onClick={() => updateForm({ gradient: moveItem(form.gradient, index, -1) })} aria-label="Move colour left">←</button>
                      <button type="button" className="live-button live-button--quiet" onClick={() => updateForm({ gradient: form.gradient.filter((_, i) => i !== index) })}>Remove</button>
                    </span>
                  ))}
                  {form.gradient.length < HACK_LIMITS.gradient ? (
                    <button type="button" className="live-button" onClick={() => updateForm({ gradient: [...form.gradient, '#FFFFFF'] })}>Add a colour</button>
                  ) : null}
                </div>
              </div>
            </div>
          </PivotOpsSection>

          <PivotOpsSection title="Announcement" description="Pinned at the top of the clip. Empty clears it. Save to send it.">
            <div className="live-grid">
              <Field label="Text" wide><input value={form.announcement.text} maxLength={200} placeholder="pizza’s here" onChange={(e) => updateForm({ announcement: { ...form.announcement, text: e.target.value } })} /></Field>
              <Field label="Tone">
                <select value={form.announcement.tone} onChange={(e) => updateForm({ announcement: { ...form.announcement, tone: e.target.value } })}>
                  <option value="info">Info</option>
                  <option value="urgent">Urgent</option>
                </select>
              </Field>
              <Field label="Link" hint="Optional"><input value={form.announcement.url} maxLength={2048} placeholder="https://…" onChange={(e) => updateForm({ announcement: { ...form.announcement, url: e.target.value } })} /></Field>
            </div>
            {form.announcement.text ? (
              <button type="button" className="live-button live-button--quiet" onClick={() => updateForm({ announcement: { text: '', tone: 'info', url: '' } })}>Clear</button>
            ) : null}
          </PivotOpsSection>

          <PivotOpsSection title="Schedule" description="In your time zone. The clip lists these in time order.">
            <ScheduleEditor items={form.schedule} onChange={(schedule) => updateForm({ schedule })} />
          </PivotOpsSection>

          <PivotOpsSection title="Intro" description="The poster the clip opens on, before onboarding. Save to send it.">
            <IntroEditor eventId={draft.eventId} saved={saved} intro={form.intro} onChange={(intro) => updateForm({ intro })} />
          </PivotOpsSection>

          <PivotOpsSection
            title="Awards"
            description="Each place once, 1 to 10; a team can win more than one. The clip shows only published teams, and decides when to reveal these. Save to send them."
          >
            {saved && detail ? (
              <AwardsEditor awards={form.awards} teams={detail.teams} onChange={(awards) => updateForm({ awards })} />
            ) : (
              <p className="live-muted">Save the event and add teams first.</p>
            )}
          </PivotOpsSection>

          <PivotOpsSection title="Advanced" description="UI copy overrides, and filling the whole form from a pasted definition (see backend/docs/just-go-hack-night-hack.example.json).">
            <div className="live-grid">
              <Field label="UI copy overrides (JSON)" wide>
                <textarea rows={3} value={form.copyText} placeholder='{"feed.empty": "no demos yet"}' onChange={(e) => updateForm({ copyText: e.target.value })} />
              </Field>
              <Field label="Paste a definition" wide>
                <textarea rows={4} value={pasted} placeholder='{"eventId": "night-hack", "event": {…}, "schedule": […]}' onChange={(e) => setPasted(e.target.value)} />
              </Field>
            </div>
            <button type="button" className="live-button" disabled={!pasted.trim()} onClick={applyPasted}>Fill the form</button>
          </PivotOpsSection>

          <div className="live-savebar">
            {errors.length ? (
              <PivotOpsBanner tone="danger" title="Not saved">
                <ul>{errors.map((error) => <li key={error}>{error}</li>)}</ul>
              </PivotOpsBanner>
            ) : null}
            <div className="live-savebar__row">
              <span className="live-muted">{dirty ? 'Unsaved changes' : saved ? 'All changes saved' : ''}</span>
              <button type="button" className="live-button live-button--primary" disabled={saving} onClick={save}>
                {saving ? 'Saving…' : draft.isNew ? 'Create event' : 'Save event'}
              </button>
            </div>
          </div>

        </>
      ) : null}
    </PivotOpsPage>
  );
}

export default PivotHackEventsPage;
