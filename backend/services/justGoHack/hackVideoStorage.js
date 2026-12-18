const { randomUUID } = require('crypto');
const s3 = require('../../aws-config');
const { skipS3DeleteOnStaging } = require('../../utilities/stagingEnvironment');

/**
 * Team demo videos go from the organizer's browser straight to S3 with a
 * short-lived presigned PUT, so a 250 MB file never passes through a dyno
 * (or Heroku's 30-second router timeout). The server then checks what
 * arrived (`headObject`) before a team points at it.
 *
 * Keys live under `justgo-hack/<eventId>/videos/` in the same bucket as
 * every other upload, and their public URL has the same form as
 * `uploadImageToS3`'s. The bucket needs a CORS rule allowing PUT from the
 * admin's origin; see `docs/just-go-hack.md`.
 */

const VIDEO_TYPES = Object.freeze({ 'video/mp4': 'mp4', 'video/quicktime': 'mov' });
const VIDEO_MAX_BYTES = 250 * 1024 * 1024;
const UPLOAD_TTL_SECONDS = 30 * 60;

function storageError(message, code, status = 503) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

function bucket() {
  const name = String(process.env.AWS_S3_BUCKET_NAME || '').trim();
  if (!name) throw storageError('Video storage is not configured.', 'HACK_STORAGE_UNCONFIGURED');
  return name;
}

function videoPrefix(eventId, teamId) {
  return `justgo-hack/${eventId}/videos/${teamId}-`;
}

/** True when `key` is one this event and team could have been handed. */
function isTeamVideoKey(key, eventId, teamId) {
  if (typeof key !== 'string' || key.includes('..')) return false;
  const prefix = videoPrefix(eventId, teamId);
  if (!key.startsWith(prefix)) return false;
  return /^[0-9a-f-]{36}\.(mp4|mov)$/.test(key.slice(prefix.length));
}

/** A presigned PUT for one video. The browser must send the same Content-Type. */
async function createVideoUpload({ eventId, teamId, contentType }) {
  const ext = VIDEO_TYPES[contentType];
  if (!ext) throw storageError('Choose an MP4 or MOV video.', 'INVALID_HACK_VIDEO', 400);
  const key = `${videoPrefix(eventId, teamId)}${randomUUID()}.${ext}`;
  const uploadUrl = await s3.getSignedUrlPromise('putObject', {
    Bucket: bucket(),
    Key: key,
    ContentType: contentType,
    Expires: UPLOAD_TTL_SECONDS,
  });
  return {
    uploadUrl,
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    key,
    maxBytes: VIDEO_MAX_BYTES,
    expiresInSeconds: UPLOAD_TTL_SECONDS,
  };
}

/**
 * The object's public URL, the same form `s3.upload` reports as `Location`
 * for images: the request URL the SDK would use, without a signature.
 */
async function publicObjectUrl(key) {
  const signed = await s3.getSignedUrlPromise('getObject', { Bucket: bucket(), Key: key, Expires: 60 });
  const url = new URL(signed);
  url.search = '';
  return url.toString();
}

/** `{bytes, contentType}` for an uploaded object, or null if it isn't there. */
async function inspectVideo(key) {
  try {
    const head = await s3.headObject({ Bucket: bucket(), Key: key }).promise();
    return { bytes: Number(head.ContentLength) || 0, contentType: String(head.ContentType || '').toLowerCase() };
  } catch (error) {
    if (error?.code === 'NotFound' || error?.code === 'NoSuchKey' || error?.statusCode === 404) return null;
    throw error;
  }
}

async function deleteVideo(key) {
  if (!key || skipS3DeleteOnStaging(`hack video ${key}`)) return;
  try {
    await s3.deleteObject({ Bucket: bucket(), Key: key }).promise();
  } catch (error) {
    // A stray object costs pennies; a failed admin save costs the night.
    console.warn('[hack-admin] could not delete video', { key, message: error.message });
  }
}

module.exports = {
  VIDEO_TYPES,
  VIDEO_MAX_BYTES,
  UPLOAD_TTL_SECONDS,
  videoPrefix,
  isTeamVideoKey,
  createVideoUpload,
  publicObjectUrl,
  inspectVideo,
  deleteVideo,
};
