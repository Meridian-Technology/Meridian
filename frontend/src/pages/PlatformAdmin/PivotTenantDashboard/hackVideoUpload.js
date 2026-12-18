/**
 * A team's demo video, from this browser to S3: read its size and length
 * with a <video> element, grab a poster frame to a canvas (JPEG, through the
 * image endpoint), then PUT the file to a presigned S3 URL and attach it.
 * The file never passes through Meridian's server.
 *
 * The clip plays videos progressively, untouched: MP4 or MOV, H.264 or
 * HEVC, 250 MB at most, portrait preferred.
 */
import { hackEventPaths, hackTeamPaths } from './hackEventsAdmin';

export const HACK_VIDEO_MAX_BYTES = 250 * 1024 * 1024;
export const HACK_VIDEO_ACCEPT = 'video/mp4,video/quicktime,.mp4,.m4v,.mov';
const POSTER_MAX_SIDE = 1280;
const READ_TIMEOUT_MS = 20000;

/** The Content-Type S3 will store, from the file's type or its extension; '' if it isn't one we take. */
export function videoContentType(file) {
  const type = String(file?.type || '').toLowerCase();
  if (type === 'video/mp4' || type === 'video/quicktime') return type;
  const name = String(file?.name || '').toLowerCase();
  if (/\.(mp4|m4v)$/.test(name)) return 'video/mp4';
  if (/\.mov$/.test(name)) return 'video/quicktime';
  return '';
}

/** Why a file can't be a team video, or ''. */
export function checkVideoFile(file) {
  if (!file) return 'Choose a video.';
  if (!videoContentType(file)) return 'Choose an MP4 or MOV video (H.264 or HEVC).';
  if (!file.size) return 'That video is empty.';
  if (file.size > HACK_VIDEO_MAX_BYTES) return 'Videos must be 250 MB or smaller. Export it smaller and try again.';
  return '';
}

/** The poster's pixel size: the video's shape, its long side at most `max`. */
export function posterSize(width, height, max = POSTER_MAX_SIDE) {
  if (!(width > 0) || !(height > 0)) return null;
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** Where to grab the poster: a second in, or earlier in very short clips. */
export function posterTime(durationSec) {
  if (!(durationSec > 0)) return 0;
  return Math.min(1, durationSec / 4);
}

function once(target, event, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`timed out waiting for ${event}`));
    }, timeoutMs);
    const onEvent = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('this browser can’t read that video'));
    };
    function cleanup() {
      clearTimeout(timer);
      target.removeEventListener(event, onEvent);
      target.removeEventListener('error', onError);
    }
    target.addEventListener(event, onEvent);
    target.addEventListener('error', onError);
  });
}

/**
 * `{width, height, durationSec, poster}` for a video file. `poster` is a
 * JPEG Blob, or null if the frame couldn't be drawn. Rejects if the
 * browser can't read the video at all.
 */
export async function readVideo(file, doc = document) {
  const url = URL.createObjectURL(file);
  const video = doc.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    const loaded = once(video, 'loadedmetadata', READ_TIMEOUT_MS);
    video.src = url;
    await loaded;
    const width = video.videoWidth || null;
    const height = video.videoHeight || null;
    const durationSec = Number.isFinite(video.duration) && video.duration > 0 ? Math.round(video.duration * 10) / 10 : null;
    let poster = null;
    const size = posterSize(width, height);
    if (size) {
      try {
        const seeked = once(video, 'seeked', READ_TIMEOUT_MS);
        video.currentTime = posterTime(durationSec);
        await seeked;
        const canvas = doc.createElement('canvas');
        canvas.width = size.width;
        canvas.height = size.height;
        canvas.getContext('2d').drawImage(video, 0, 0, size.width, size.height);
        poster = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86));
      } catch (_) {
        poster = null;
      }
    }
    return { width, height, durationSec, poster };
  } finally {
    video.removeAttribute('src');
    video.load?.();
    URL.revokeObjectURL(url);
  }
}

/** PUTs a file to a presigned URL, reporting progress from 0 to 1. */
export function putFile(url, file, headers = {}, onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    Object.entries(headers).forEach(([name, value]) => xhr.setRequestHeader(name, value));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300
      ? resolve()
      : reject(new Error(`S3 refused the upload (${xhr.status}).`)));
    // A CORS refusal looks like this too: the bucket must allow PUT from this site.
    xhr.onerror = () => reject(new Error('The upload didn’t reach storage. Check the connection, or the bucket’s CORS rule.'));
    xhr.onabort = () => reject(new Error('The upload was cancelled.'));
    xhr.send(file);
  });
}

function failure(result, fallback) {
  return new Error(result?.data?.message || result?.error || fallback);
}

/**
 * The whole flow for one team. `request` is `authenticatedRequest`. Resolves
 * with `{team, warning}`: a warning when the browser couldn't read the video
 * (it's attached without size, length or poster).
 */
export async function uploadTeamVideo({
  eventId,
  teamId,
  file,
  request,
  onStage = () => {},
  onProgress = () => {},
  read = readVideo,
  put = putFile,
}) {
  const problem = checkVideoFile(file);
  if (problem) throw new Error(problem);
  const contentType = videoContentType(file);

  onStage('Reading the video…');
  let meta = { width: null, height: null, durationSec: null, poster: null };
  let warning = '';
  try {
    meta = await read(file);
  } catch (_) {
    warning = 'This browser couldn’t read the video, so it has no poster or size. It may not play in the clip: check it’s H.264 or HEVC.';
  }

  let posterUrl = null;
  if (meta.poster) {
    onStage('Uploading the poster…');
    const form = new FormData();
    form.append('image', meta.poster, 'poster.jpg');
    const posted = await request(hackEventPaths(eventId).image, { method: 'POST', data: form });
    if (posted.data?.success) posterUrl = posted.data.data.url;
    else warning = 'The poster frame didn’t upload; the video is attached without one.';
  }

  onStage('Getting an upload link…');
  const paths = hackTeamPaths(eventId, teamId);
  const signed = await request(paths.videoUpload, { method: 'POST', data: { contentType, bytes: file.size } });
  if (!signed.data?.success) throw failure(signed, 'Couldn’t start the upload.');
  const { upload } = signed.data.data;

  onStage('Uploading the video…');
  await put(upload.uploadUrl, file, upload.headers, onProgress);

  onStage('Attaching it to the team…');
  const attached = await request(paths.video, {
    method: 'POST',
    data: { key: upload.key, posterUrl, width: meta.width, height: meta.height, durationSec: meta.durationSec },
  });
  if (!attached.data?.success) throw failure(attached, 'The video uploaded but couldn’t be attached. Try again.');
  return { team: attached.data.data.team, warning };
}
