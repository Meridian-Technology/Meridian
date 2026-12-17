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

## Admin API, mounted at `/admin/pivot/hack-events` (platform admin)

- `GET /` — list events.
- `GET /:eventId` — the full event: definition, all teams (incl. unpublished,
  member devices hidden), vote counts, open reports.
- `PUT /:eventId` — create/update the definition (everything under `event`
  plus `status: draft | open | closed`, `announcement`, `schedule`).
- `POST /:eventId/teams`, `PUT /:eventId/teams/:teamId`,
  `DELETE /:eventId/teams/:teamId` — edit team cards, `published`, `order`.
- `POST /:eventId/teams/:teamId/video` — attach a video (see Video below).
- `POST /:eventId/image` — wordmark / cover / poster images (same pipeline as
  live events' image upload).
- `POST /:eventId/reports/:reportId/resolve`.

## Video

Organizers upload from the browser. Videos are played progressively by
AVPlayer (no transcoding): MP4/MOV, H.264 or HEVC, ≤ 250 MB, portrait
preferred. The admin page reads width/height/duration in the browser and
grabs a poster frame (canvas → JPEG → image upload) before saving.
