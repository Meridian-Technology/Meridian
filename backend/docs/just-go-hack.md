# Just Go Hack: server ↔ clip contract

A hackathon night in the Just Go App Clip. Attendees scan a QR into the clip,
swipe a vertical feed of team demo videos, vote, open team cards, and see the
schedule and announcements. Teams check in with a team code. **Organizers add
videos and team info through Pivot admin (the "web portal")**; the clip's
submit flow is a labelled demo and never uploads.

First event: `night-hack` (Night Hack by Founders, Inc.). The clip binary is
generic: every name, image, color and string specific to an event comes from
the server, so it can change after App Review and no third-party brand is
hardcoded in the binary.

## Links

- Clip: `https://justgo.lol/clip/<city>?hack=<eventId>` (the `/clip/` prefix
  is already a registered App Clip experience; the param needs no new Apple
  approval). The full app handles the same URL.
- `eventId`: `^[a-z0-9][a-z0-9-]{1,47}$`.

## Device identity

The clip sends its anonymous keychain id as `X-JustGo-Device`
(`^[A-Za-z0-9_-]{8,128}$`). It keys votes, team membership and reports.
Requests without it can still read the event; writes need it.

## Public API, mounted at `/pivot/hack` (no auth, `Cache-Control: no-store`)

All responses use `{ success, data }` or `{ success: false, message, code }`.
Messages are lowercase, friendly, and safe to show in the UI.

### `GET /pivot/hack/:eventId` → `HackSnapshot`

```jsonc
{
  "serverTime": "2026-12-17T02:00:00.000Z",
  "event": {
    "id": "night-hack",
    "title": "Night Hack",
    "host": "Founders, Inc.",            // nullable
    "tagline": "An evening to build. Then show us what works.",
    "venue": "Fort Mason, San Francisco",  // nullable
    "startsAt": "ISO", "endsAt": "ISO",   // nullable
    "submissionsDueAt": "ISO",            // nullable
    "links": [{ "label": "luma", "url": "https://luma.com/nighthack" }],
    "brand": {
      "wordmarkUrl": "https://…png",       // nullable; white-on-transparent title art
      "coverUrl": "https://…jpg",          // nullable; hold / header art
      "colors": {                          // all hex #RRGGBB; every key optional, client has defaults
        "background": "#12020F", "surface": "#1E0A22", "text": "#FFFFFF",
        "muted": "#B9A6C9", "accent": "#FF3DB8", "accentText": "#12020F",
        "gradient": ["#00E5FF", "#5B2BFF", "#FF2BD6", "#FF3B1F", "#FFE600"]
      }
    },
    "copy": { "<key>": "string" },        // optional UI string overrides
    "features": { "vote": true, "schedule": true, "checkIn": true, "submit": true },
    "voting": { "open": true },           // closed → votes are shown but refused
    "submit": {
      "mode": "demo",                      // "demo" | "closed". "demo": the clip's flow ends on a labelled screen, nothing uploads
      "message": "string"                   // shown at the end of the demo flow / on the closed screen
    }
  },
  "announcement": { "id": "a1", "text": "pizza's here", "tone": "info", "url": null, "updatedAt": "ISO" }, // or null; tone: info | urgent
  "schedule": [{ "id": "s1", "at": "ISO", "title": "submissions due", "detail": null }],
  "teams": [{                               // published teams only, in feed order
    "id": "t_…",
    "name": "string (≤40)",
    "tagline": "string|null (≤90)",
    "bio": "string|null (≤600)",
    "location": "string|null (≤60)",       // e.g. "San Francisco" or "table 12"
    "members": [{ "name": "≤32", "role": "≤32|null", "url": "https|null" }],   // ≤ 4
    "links": [{ "label": "≤24", "url": "https" }],                            // ≤ 4 (demo, repo…)
    "tools": ["≤24"],                                                         // ≤ 8
    "video": { "url": "https://…", "posterUrl": "https://…|null", "width": 1080, "height": 1920, "durationSec": 74.2 }, // published teams always have one
    "votes": 12
  }],
  "you": {
    "votedTeamIds": ["t_…"],
    "team": { "id": "t_…", "name": "…", "code": "K7QX", "published": false, "memberCount": 2 } // null when not checked in
  }
}
```

Unknown or closed events: `404` with `code: "HACK_NOT_FOUND"`. Drafts
(`status: "draft"`) are 404 publicly.

### Writes (need `X-JustGo-Device`)

| Route | Body | Result |
| --- | --- | --- |
| `POST /:eventId/votes` | `{ teamId, on }` | `{ teamId, votes, votedTeamIds }`. One vote per device per team, toggled. Refused when `voting.open` is false (`409 VOTING_CLOSED`). |
| `POST /:eventId/teams` | `{ name, memberName }` | Check-in: creates an unpublished team with a 4-char code (no 0/O/1/I), device becomes its captain → `{ team }` (same shape as `you.team`). One team per device per event (`409 ALREADY_ON_TEAM`). |
| `POST /:eventId/teams/join` | `{ code, memberName }` | Joins by code (case-insensitive), max 4 members (`409 TEAM_FULL`, `404 BAD_CODE`) → `{ team }`. |
| `POST /:eventId/teams/leave` | `{}` | Leaves; an empty team is deleted unless published → `{ team: null }`. |
| `POST /:eventId/reports` | `{ teamId, reason }` | Stores a report for admin review (`reason` ≤ 280) → `{ ok: true }`. Rate-limited. |

Names are trimmed, collapse whitespace, and run through the existing
profanity filter if one exists (refuse with a friendly message).

Details the table leaves out:

- Check-in answers `201`, a report `201`; everything else `200`.
- `on` must be a boolean. Toggling to the state you're already in is a no-op
  and returns the current count.
- Joining the team you're already on returns that team (safe to retry).
  Leaving when you're not on a team returns `{ team: null }`.
- A second report from the same device about the same team replaces the
  first one's reason while it's open.
- The shared part of the snapshot (event, schedule, teams, vote counts) can
  be up to ~2 seconds old; `you` and write responses are always fresh.

Other error codes the clip may see (all with a friendly `message`):

| Status | `code` | When |
| --- | --- | --- |
| 400 | `DEVICE_REQUIRED` | A write without a valid `X-JustGo-Device`. |
| 400 | `INVALID_NAME` | Empty, a link, or caught by the profanity filter. |
| 400 | `INVALID_REQUEST` | A malformed vote, or a report without a reason. |
| 404 | `TEAM_NOT_FOUND` | Voting on or reporting a team that isn't there (or isn't published, for votes). |
| 409 | `CHECK_IN_CLOSED` | Check-in or join while `features.checkIn` is false. |
| 409 | `TOO_MANY_TEAMS` | The event already has 300 teams. |
| 429 | `RATE_LIMITED` | Per device and per address (generous: a venue's Wi-Fi is one address). |
| 503 | `HACK_UNAVAILABLE` | The server couldn't reach its database. Retry. |

`JUSTGO_HACK_DISABLED=1` on the server turns every public route into
`404 HACK_NOT_FOUND`.

## Admin API, mounted at `/admin/pivot/hack-events` (platform admin)

- `GET /` — list events.
- `GET /:eventId` — the full event: definition, all teams (incl. unpublished,
  with their join `code`; member devices hidden, shown only as
  `checkedIn: true`), vote counts, open reports, totals.
- `PUT /:eventId` — create/update: `{ event, status, announcement, schedule,
  create }`. `event` is everything under the snapshot's `event` but `id`;
  `status` is `draft | open | closed` (new events default to `draft`);
  `announcement` is `{ text, tone, url }` or null (its `id` changes only
  when the words change); `create: true` refuses an id that's taken.
  `backend/docs/just-go-hack-night-hack.example.json` is a ready body.
- `POST /:eventId/teams`, `PUT /:eventId/teams/:teamId`,
  `DELETE /:eventId/teams/:teamId` — edit team cards and `published`. A PUT
  keeps fields it leaves out. A PUT that sends `members` must send the
  `membersAt` it read; if someone joined or left from the clip since, it's
  refused with `409 HACK_TEAM_CHANGED`. A team needs a video to publish.
  Deleting a team deletes its votes and video and frees its members.
- `POST /:eventId/teams/reorder` — `{ teamIds }` in feed order.
- `POST /:eventId/teams/:teamId/video/upload`,
  `POST /:eventId/teams/:teamId/video`, `DELETE /:eventId/teams/:teamId/video`
  — see Video below. Removing a video unpublishes the team.
- `POST /:eventId/image` — wordmark / cover / poster images (same pipeline as
  live events' image upload), stored under `justgo-hack/<eventId>/images/`.
- `POST /:eventId/reports/:reportId/resolve`.

## Video

Organizers upload from the browser. Videos are played progressively by
AVPlayer (no transcoding): MP4/MOV, H.264 or HEVC, ≤ 250 MB, portrait
preferred. The admin page reads width/height/duration in the browser and
grabs a poster frame (canvas → JPEG → image upload) before saving.

The file goes from the browser straight to S3, never through a dyno (so
Heroku's 30-second router timeout doesn't apply):

1. `POST …/video/upload` `{ contentType, bytes }` (`video/mp4` or
   `video/quicktime`, ≤ 250 MB) → `{ upload: { uploadUrl, method: "PUT",
   headers, key, maxBytes, expiresInSeconds } }`. A presigned PUT, valid
   30 minutes, for `justgo-hack/<eventId>/videos/<teamId>-<uuid>.mp4|mov`.
2. The browser PUTs the file to `uploadUrl` with exactly `headers`
   (`Content-Type`).
3. `POST …/video` `{ key, posterUrl, width, height, durationSec }`. The
   server checks the object (`headObject`): over 250 MB or not MP4/MOV is
   deleted and refused. The team's `video.url` is the object's public URL,
   in the same form as image uploads
   (`https://<bucket>.s3.<region>.amazonaws.com/<key>`). A replaced video's
   object is deleted (never on staging, which shares the bucket).

The bucket needs a CORS rule so the admin's browser can PUT to it:

```json
[
  {
    "AllowedOrigins": ["https://www.meridian.study", "https://meridian.study", "http://localhost:3000"],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": ["content-type"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

The server's AWS key signs the PUT, so it needs `s3:PutObject`,
`s3:GetObject` (for `headObject`) and `s3:DeleteObject` on
`<bucket>/justgo-hack/*`, and `AWS_REGION` must be the bucket's region
(a presigned URL isn't redirected the way the SDK's own uploads are).
Add the staging admin's origin if videos are uploaded from staging. Videos
are read publicly the same way images are: if public reads come from a
bucket policy scoped by prefix, it must cover `justgo-hack/*`.
