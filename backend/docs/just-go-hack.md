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
      "colors": {                          // all hex #RRGGBB; every key optional, the clip falls back to Just Go's tones
        "background": "#180709", "surface": "#261316", "text": "#FCFCF0",
        "muted": "#B8AFA6", "accent": "#F2EF11", "accentText": "#180709",
        "secondary": "#670598",            // the "just watching" block and the team step
        "alert": "#F12E0A",                // the "pencils down" screen
        "prompt": "#FCFCF0",               // the question screens (name, team name, code)
        "gradient": ["#00E5FF", "#FFE600"] // legacy, unused by the night arc
      },
      "fonts": {                           // nullable urls to .otf/.ttf over https, loaded by the clip at runtime
        "title": "https://…/ApfelGrotezk-Regular.otf",  // headlines, clock, team names (else Les Flos)
        "mono": "https://…/FragmentMono-Regular.ttf"    // labels, kickers, small print (else Space Mono)
      }                                    // use the partner's real fonts, licensed for app embedding (OFL is fine)
    },
    "copy": { "<key>": "string" },        // optional UI string overrides
    "features": { "vote": true, "schedule": true, "checkIn": true, "submit": true },
    "voting": { "open": true },           // closed → votes are shown but refused
    "submit": {
      "mode": "demo",                      // "demo" | "closed". "demo": the clip's flow ends on a labelled screen, nothing uploads
      "message": "string"                   // shown at the end of the demo flow / on the closed screen
    },
    "phase": "hacking",                    // "doors" | "hacking" | "judging" | "demos" | "awards" | "wrap" | null (auto: derive from the times)
    "demo": false,                         // true: a demo night. Each phone plays the whole night on its own ~2 min clock (phase, on-stage and awards are scripted on the phone) and writes nothing back: team, votes and submission stay on the phone. For a QR people try away from the event (accelerator application, App Review).
    "onStageTeamId": "t_…",                // nullable; the team demoing now, always one of `teams`
    "intro": {                             // nullable; the poster intro before onboarding
      "layout": "backdrop",                // "poster" | "backdrop" | "card"
      "imageUrl": "https://…",             // nullable
      "imageEnd": 0.9,                     // nullable; 0.3–0.95, backdrop only: where the image fades into `color`
      "color": "#1A1714",                  // nullable; the intro's background
      "align": "left",                     // "left" | "center"
      "presenter": { "name": "founders, inc.", "label": "{name} presents", "logoUrl": null }, // nullable; label nullable (≤40), name ≤60
      "kicker": null,                      // nullable, ≤60
      "title": "night hack",               // nullable, ≤60
      "body": "come make something you want to show off.", // nullable, ≤200
      "facts": [{ "label": "when", "value": "thu oct 30 · check-in 4pm" }], // ≤4; label ≤16, value ≤80
      "cta": "step in",                    // nullable, ≤24
      "link": { "label": "luma", "url": "https://…" } // nullable; label ≤24
    }
  },
  "announcement": { "id": "a1", "text": "pizza's here", "tone": "info", "url": null, "updatedAt": "ISO" }, // or null; tone: info | urgent
  "schedule": [{ "id": "s1", "at": "ISO", "title": "submissions due", "detail": null }],
  "awards": [{ "teamId": "t_…", "place": 1, "title": "first place" }], // ≤10, by place; title nullable (≤40); [] when none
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

The night arc:

- `event.phase` is set by the organizer from the admin page during the
  night. `null` (the default) means auto: the clip works the phase out from
  `startsAt`, `submissionsDueAt`, `endsAt` and the schedule. Events saved
  before these fields existed read as `null`.
- `event.onStageTeamId` is the team demoing right now, or `null`. It is
  always the id of a team in `teams`: a team that is unpublished or deleted
  reads as `null`.
- `event.intro` is `null` or has every key above (missing pieces are
  `null`, `facts` is `[]`). `{name}` in `presenter.label` is the clip's to
  fill in with `presenter.name`. `imageEnd` is `null` unless `layout` is
  `backdrop`.
- `awards` is always present (`[]` when none), sorted by `place`; places
  are whole numbers 1–10 and unique, and a team may win more than one. Only
  published teams appear. It's sent whatever the phase; the clip decides
  when to show it.

### Demo opens

When a phone opens a `demo: true` night, in the clip or the app, platform
admins get a push: "someone opened the demo". They're the admins with a push
token on the ops tenant (`MERIDIAN_OPS_TENANT_KEY`, default `sf`), as for job
failure alerts. A phone counts as a new open after 10 minutes without asking
for the snapshot, so polling and quick app switches don't push again. At most
10 pushes a minute per dyno. `justgo_hack_opens` keeps each phone's last visit
and open count for 90 days.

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
  awards, create }`. `event` is everything under the snapshot's `event` but `id`;
  `status` is `draft | open | closed` (new events default to `draft`);
  `announcement` is `{ text, tone, url }` or null (its `id` changes only
  when the words change); `awards` is `[{ teamId, place, title }]` (left
  out: kept as stored); `create: true` refuses an id that's taken.
  `backend/docs/just-go-hack-night-hack.example.json` is a ready body.
  Validation: an unknown `phase`, intro `layout`/`align`, a non-https intro
  image, logo or link, a bad intro `color`, `imageEnd` outside 0.3–0.95,
  more than 4 facts, or a bad/duplicate award `place` is a 400 with
  reasons. Blank intro pieces (a fact missing half, a presenter without a
  name) are dropped. An `onStageTeamId` or award `teamId` that isn't a team
  of this event is dropped; one that's unpublished is kept but left out of
  the snapshot until it's published.
- `PUT /:eventId/live` — `{ phase, onStageTeamId }`, either or both: the
  live controls. Changes only those two fields, so they can be flipped
  during the demos without saving the rest of the form. `onStageTeamId`
  must be a team of this event (`404 HACK_TEAM_NOT_FOUND`) or null. Returns
  the full event like `GET`.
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
- `POST /:eventId/image` — wordmark / cover / poster / intro / presenter
  logo images (same pipeline as live events' image upload), stored under
  `justgo-hack/<eventId>/images/`.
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
