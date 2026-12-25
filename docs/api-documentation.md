# API Documentation
## Church 2.0 Integration & REST API v1.0

> **Implementation status:** the endpoints in this document are implemented by
> the backend under the `/api/v1` prefix (see `backend/src/routes/v1.js`) and are
> the contract for external integrations (accounting, payment gateways, bulk
> SMS, mobile apps). The web app itself uses a legacy unversioned `/api/*` alias
> with camelCase payloads - both coexist and share the same data.

This document defines the REST API endpoints and data payloads required for integrating external accounting software (e.g., QuickBooks), payment gateways (e.g., Stripe, M-Pesa), bulk SMS providers, and external mobile applications.

---

### 1. Authentication

All requests must contain a valid Bearer token in the `Authorization` header.

```http
Authorization: Bearer <access_token>
```

#### 1.1 Sign In
* **Endpoint**: `POST /api/v1/auth/login`
* **Request Payload**:
```json
{
  "email": "admin@maximummiracle.org",
  "password": "securepassword123"
}
```
* **Response Payload (MFA Required)**:
```json
{
  "status": "mfa_required",
  "mfa_token": "mfa_temp_token_abc123",
  "method": "authenticator_app",
  "methods": ["email", "sms"]
}
```
* **Request MFA code**: `POST /api/v1/auth/mfa/request`
  - Payload: `{"mfa_token": "mfa_temp_token_abc123", "method": "email"}` (method: `email` or `sms`; `sms` requires a phone on file)
  - The server emails/texts a 6-digit code (expires in 10 minutes) and returns `{"status": "ok"}`. In non-production without a provider configured, the response also includes `debug_code` for local testing.
* **Verify MFA**: `POST /api/v1/auth/mfa/verify`
  - Payload: `{"mfa_token": "mfa_temp_token_abc123", "code": "123456"}`
  - Response: `{"access_token": "jwt_token_here", "expires_in": 3600}`
  - Codes are single-use; 5 wrong attempts invalidate a code.

#### 1.2 Sign-in security & sessions
Hardened sign-in layer shared by `/api/v1/auth` and the SPA's `/api/auth`:
- **Lockout**: 5 failed password attempts locks the account for 15 minutes
  (`423` with `retryAfter` seconds). Successful sign-in resets the counter.
- **Revocable sessions**: every access token is bound to a server-side session.
  Logging out, changing/resetting the password, or signing out all devices
  revokes sessions immediately (tokens return `401`).
- **MFA**: privileged roles (`platform_admin`, `hq_admin`, `branch_admin`,
  `ministry_leader`) always require MFA regardless of preference. Available
  methods: emailed/texted one-time codes, authenticator app (TOTP), and
  single-use recovery codes.
- Legacy tokens without a session id are rejected.

Relevant endpoints (legacy unversioned `/api/auth/*` shown; `/api/v1/auth/*`
mirrors the documented shapes for login/MFA):
```
POST /api/auth/logout                  Revoke the current session
POST /api/auth/logout-all              Revoke every session for the account
GET  /api/auth/sessions                List active sessions (current flagged)
POST /api/auth/sessions/:id/revoke     Revoke one session
POST /api/auth/change-password         {currentPassword,newPassword} - revokes other sessions
POST /api/auth/reauthenticate          {password} -> short-lived reauthToken for sensitive ops
POST /api/auth/totp/setup              -> {secret, uri} to add an authenticator app
POST /api/auth/totp/verify             {code} -> enables TOTP
POST /api/auth/totp/disable            {password|reauthToken} (members only)
POST /api/auth/recovery-codes          {password|reauthToken} -> 10 fresh single-use codes
POST /api/auth/forgot-password         {email} - enumeration-safe reset code request
POST /api/auth/reset-password          {email, code, password} - revokes all sessions
```
#### 1.3 Register (Self-Service)
* **Endpoint**: `POST /api/v1/auth/register`
* **Request Payload**:
```json
{
  "full_name": "Jane Wanjiku",
  "email": "jane@example.com",
  "password": "securepassword123",
  "branch_id": "b1111111-1111-1111-1111-111111111111"
}
```
* **Response**: `201 Created`
```json
{
  "access_token": "jwt_token_here",
  "expires_in": 3600,
  "user": {
    "id": 5,
    "email": "jane@example.com",
    "name": "Jane Wanjiku",
    "role": "member",
    "branch_id": "b1111111-1111-1111-1111-111111111111"
  }
}
```
* Creates a `member`-role account (MFA off) plus a matching directory record in one transaction. A duplicate email returns `409 Conflict`.

#### 1.4 List Branches (public)
* **Endpoint**: `GET /api/v1/auth/branches`
* Used by registration forms for the campus picker. No token required.
* **Response Payload**:
```json
[
  { "id": "b1", "name": "Nairobi CBD", "location": "Embassy Cinema, Latema Road, Nairobi" }
]
```
---

### 2. Branch Management

#### 2.1 Get All Branches
* **Endpoint**: `GET /api/v1/branches`
* **Response Payload**:
```json
[
  {
    "id": "b1111111-1111-1111-1111-111111111111",
    "name": "Nairobi CBD",
    "location": "HQ Center, Nairobi",
    "member_count": 1240,
    "created_at": "2024-01-15T08:00:00Z"
  },
  {
    "id": "b2222222-2222-2222-2222-222222222222",
    "name": "Kawangware",
    "location": "Kawangware, Nairobi",
    "member_count": 450,
    "created_at": "2024-06-10T10:30:00Z"
  }
]
```

#### 2.2 Create New Branch (HQ Only)
* **Endpoint**: `POST /api/v1/branches`
* **Request Payload**:
```json
{
  "name": "Nakuru",
  "location": "Hyde Park Corner, London"
}
```
* **Response**: `201 Created` with branch object.

---

### 3. Membership Directory

#### 3.1 List Members (Paginated & Filterable)
* **Endpoint**: `GET /api/v1/members?branch_id=b2222222-2222-2222-2222-222222222222&query=Smith&limit=20`
* **Response Payload**:
```json
{
  "data": [
    {
      "id": "m9999999-9999-9999-9999-999999999999",
      "first_name": "John",
      "last_name": "Smith",
      "email": "john.smith@email.com",
      "phone": "+15550199",
      "family_id": "f5555555-5555-5555-5555-555555555555",
      "spiritual_milestones": ["Baptized: 2024-05-12"],
      "engagement_score": 85
    }
  ],
  "pagination": {
    "total": 1,
    "limit": 20,
    "page": 1
  }
}
```

#### 3.2 Create Member
* **Endpoint**: `POST /api/v1/members`
* **Request Payload**:
```json
{
  "branch_id": "b2222222-2222-2222-2222-222222222222",
  "first_name": "Sarah",
  "last_name": "Smith",
  "email": "sarah.smith@email.com",
  "phone": "+15550200",
  "family_id": "f5555555-5555-5555-5555-555555555555"
}
```

---

### 4. Financial Ledger

#### 4.1 Record Financial Transaction
* **Endpoint**: `POST /api/v1/financials/transactions`
* **Request Payload**:
```json
{
  "branch_id": "b2222222-2222-2222-2222-222222222222",
  "member_id": "m9999999-9999-9999-9999-999999999999",
  "amount": 250.00,
  "category": "Tithe",
  "payment_method": "Credit Card"
}
```
* **Response Payload**:
```json
{
  "transaction_id": "t8888888-8888-8888-8888-888888888888",
  "receipt_number": "REC-2026-10294",
  "receipt_url": "https://api.maximummiracle.org/receipts/REC-2026-10294.pdf",
  "status": "Success"
}
```

---

### 5. AI Services

#### 5.1 Categorize Prayer Request
* **Endpoint**: `POST /api/v1/ai/prayer/categorize`
* **Request Payload**:
```json
{
  "text": "My grandmother is currently in the hospital battling severe pneumonia. Please pray for her recovery and strength for our family."
}
```
* **Response Payload**:
```json
{
  "category": "Healing",
  "confidence": 0.98,
  "action_route": "Counseling & Care Department",
  "tags": ["hospital", "pneumonia", "recovery"]
}
```

#### 5.2 Repurpose Sermon
* **Endpoint**: `POST /api/v1/ai/sermon/repurpose`
* **Request Payload**:
```json
{
  "title": "The Power of Faithful Giving",
  "transcript": "When we look at giving, it is not merely about money. It is an act of trust. In Malachi, we see that trust is tested..."
}
```
* **Response Payload**:
```json
{
  "devotional": {
    "day1": "Reflecting on Trust: Giving is a spiritual index...",
    "day2": "Testing the Windows of Heaven...",
    "day3": "Communities Sustained by Generosity..."
  },
  "social_media_quotes": [
    "\"Giving is not merely about money. It is an act of trust.\"",
    "\"Trust is tested in our stewardship and proven in our community.\""
  ],
  "discussion_questions": [
    "What does trust mean to you when it comes to financial stewardship?",
    "How have you experienced community support in times of testing?"
  ]
}
```

---

### 6. Kids Zone (Children's Ministry Content)

Children's ministry leaders and campus admins publish the library that the
**Kids** area of the member app renders: story books, cartoons, memory verses
and games. It is stored as one JSON document per church, so a single request
publishes the whole library.

#### 6.1 Publish the Kids Zone Library
* **Endpoint**: `PATCH /api/v1/churches/:id/kids-zone`
* **Roles**: `hq_admin`, `branch_admin`, `ministry_leader`, `platform_admin`
  (admins may only write to their own church; `platform_admin` may write to any)
* **Request Payload** (send the whole library; omitted lists are cleared):
```json
{
  "kidsZone": {
    "channelName": "Maximum Miracle Kids",
    "tagline": "Play | Learn | Grow | With Jesus",
    "channelUrl": "https://youtube.com/@YourChurchKids",
    "channelFeedUrl": "https://youtube.com/@YourChurchKids",
    "channelFeedAt": "2026-11-09T09:30:00.000Z",
    "channelFeedNote": "",
    "channelItems": [
      {
        "id": "feed_1a2b3c",
        "title": "David and Goliath",
        "url": "https://youtube.com/watch?v=VIDEO_ID",
        "thumbnail": "https://i.ytimg.com/vi/VIDEO_ID/hqdefault.jpg",
        "published": "2026-11-01T10:00:00Z",
        "provider": "youtube",
        "channelName": "Maximum Miracle Kids"
      }
    ],
    "stories": [
      {
        "id": "kid_s1",
        "title": "Noah and the Big Ark",
        "section": "old",
        "link": "https://youtube.com/watch?v=VIDEO_ID",
        "offlineLink": "https://cdn.example.org/noah.mp4",
        "image": "https://example.org/noah.jpg",
        "caption": "God kept Noah and his family safe."
      }
    ],
    "cartoons": [],
    "verses": [
      { "id": "kid_v1", "reference": "Mark 10:14", "text": "Suffer the little children to come unto me..." }
    ],
    "games": [
      { "id": "kid_g1", "title": "Bible Memory Match", "link": "https://example.org/games", "icon": "game" }
    ]
  }
}
```
* **Field notes**
  - `section` is `old` or `new` (the Old/New Testament filter and the in-app quiz).
  - `image` is optional; without it the app draws its own colourful cover art.
  - `offlineLink` is optional. Point it at a direct MP4/WebM/audio file and the
    app saves it on each phone for offline playback; YouTube/Vimeo page links
    cannot be downloaded.
  - `channelItems` are the related links an admin approved after linking the
    channel. They are optional and are rendered by the member app as cartoons.
    `channelFeedUrl`, `channelFeedAt` and `channelFeedNote` record which link
    produced the list and whether the platform exposed a public feed.
  - Store plain `https://` links only - the app refuses any other scheme, and
    YouTube/Vimeo links play inside the app while other links open externally.
* **Response**: `200 OK` with the church object, including `kidsZone`.
* **Read it back**: `GET /api/v1/churches` returns `kidsZone` on the church.

#### 6.2 Resolve a Channel's Related Links
* **Endpoint**: `GET /api/channel-feed?url=<public-channel-or-page-url>`
* **Auth**: public
* **Response**: `{ provider, sourceUrl, channel, items, note }`, where each item
  has `id`, `title`, `url`, `thumbnail`, `published` and `provider`.

YouTube channels and playlists are read through YouTube's public RSS feed.
Other public channel pages are read once for Open Graph metadata and links that
belong to the same page/channel. Facebook, TikTok and Instagram may not expose
a public video list; in that case the endpoint still returns the canonical
channel link and a clear `note`. Only public HTTPS pages are fetched, redirects
are revalidated, private/local hosts are rejected, and responses are size- and
time-limited. The admin console uses this before publishing `channelItems`.

#### 6.3 Cache an Offline Media File
* **Endpoint**: `GET /api/v1/kids/media?url=<direct-mp4-webm-or-audio-url>`
* **Auth**: any signed-in member or staff account
* **Response**: the original media bytes with their `video/*` or `audio/*`
  content type. The app stores the response in IndexedDB on the phone.

The app first tries the media host directly. If that host blocks browser CORS,
this same-origin endpoint fetches the public HTTPS file so the offline download
still works. Private/local addresses, non-HTTPS links, web pages and files over
300 MB are rejected. It is a download/caching helper only; the member app still
cannot publish or change Kids Zone content.

---

### 7. Registration Intake, Discipleship & Sermon Studio

Members register themselves from the app, so the office never retypes a sign-up
form. Every self-registration creates an **intake record** that already carries
the campus the member chose and the pastor who will follow them up, plus a card
in the assimilation pipeline. The console's *Registration Desk* reads this
record; the *Discipleship* and *Sermon Studio* panels read the other two
resources below.

Registration roles: `hq_admin`, `branch_admin`, `ministry_leader`,
`platform_admin`. Scope follows the rest of the API - a `branch_admin` or
`ministry_leader` is hard-locked to their own campus, and `hq_admin` may
target any campus with `?branch=<id>`.

#### 7.1 List Registrations
* **Endpoint**: `GET /api/v1/registrations`
* **Roles**: the registration roles above
* **Query**: `?church=ch1` (defaults to the caller's church), `?branch=b2` (HQ only)
* **Response**: `200 OK`, newest first, at most 500 rows
```json
[
  {
    "id": "reg_8f2c1a",
    "branchId": "b1",
    "branchName": "Nairobi CBD",
    "name": "Amina Wekesa",
    "email": "amina@email.com",
    "phone": "+254700111222",
    "source": "app",
    "status": "assigned",
    "assignedPastorId": "m11",
    "assignedPastorName": "Joseph Njoroge",
    "note": null,
    "submittedAt": "2026-09-22T06:12:00.000Z",
    "updatedAt": "2026-09-22T06:12:00.000Z",
    "contactedAt": null,
    "welcomedAt": null
  }
]
```

#### 7.2 File a Registration (walk-in or phone call)
* **Endpoint**: `POST /api/v1/registrations`
* **Roles**: the registration roles above
* **Request Payload**:
```json
{
  "name": "Grace Otieno",
  "email": "grace.o@email.com",
  "phone": "+254733444555",
  "branchId": "b2",
  "note": "Came with a neighbour."
}
```
* **Behaviour**: the campus pastor with the fewest open registrations is
  assigned automatically (positions matching `pastor`, `bishop`,
  `reverend`, `vicar` or `shepherd`). Status becomes `assigned` when a
  pastor was found, otherwise `pending` for the office to pick one.
* **Response**: `201 Created` with the registration object.
* **Errors**: `400` when `name` is missing or no campus can be resolved.

#### 7.3 Move a Registration Along
* **Endpoint**: `PATCH /api/v1/registrations/:id`
* **Roles**: the registration roles above
* **Request Payload** (send only what changes):
```json
{
  "status": "welcomed",
  "assignedPastorId": "auto",
  "note": "Prayed with her after the 2nd service."
}
```
* **Field notes**
  - `status` is one of `pending`, `assigned`, `contacted`, `welcomed`,
    `declined`. Setting `contacted` or `welcomed` stamps the matching
    timestamp.
  - `assignedPastorId: "auto"` asks the server to pick the least-loaded
    campus pastor; pass a member id to hand the follow-up to someone specific,
    or an empty string to unassign.
* **Response**: `200 OK` with the updated registration.

#### 7.4 Save a Member's Discipleship Journey
* **Endpoint**: `PATCH /api/v1/members/:id/discipleship`
* **Roles**: the registration roles above (campus-scoped)
* **Request Payload**: the whole journey document
```json
{
  "discipleship": {
    "stage": "Foundations Class",
    "index": 2,
    "mentor": "Joseph Njoroge",
    "notes": [
      { "text": "Asked about baptism classes.", "at": "2026-09-22T07:00:00.000Z", "by": "Church office" }
    ],
    "history": [
      { "stage": "Baptised", "at": "2026-09-20T07:00:00.000Z", "by": "Church office" }
    ]
  }
}
```
* **Field notes**: the stages are `New Believer`, `Baptised`,
  `Foundations Class`, `Small Group`, `Serving`, `Discipling Others`.
  Send `null` to clear the journey. The same document is returned on the
  member record, and the member app renders it on the Profile tab.
* **Response**: `200 OK` `{ "id": "m7", "discipleship": { ... } }`

#### 7.5 List & Create Sermon Outlines
* **Endpoints**: `GET /api/v1/sermon-plans`, `POST /api/v1/sermon-plans`
* **Roles**: `hq_admin`, `branch_admin`, `ministry_leader`, `platform_admin`
  - Sermon presentations are the pastor's tool, and pastors hold the
    ministry-leader role, so that role owns this content alongside the admins.
* **Query**: `?branch=b1` - a campus sees its own outlines plus the
  church-wide ones (`branch_id` null).
* **Create Payload**:
```json
{
  "title": "Faith That Moves Mountains",
  "series": "Kingdom Faith",
  "scripture": "Mark 11:22-24",
  "bigIdea": "Faith is not a feeling - it is acting on what God has already said.",
  "preacher": "Pastor Joseph Njoroge",
  "date": "2026-09-27",
  "branchId": "b1",
  "status": "ready",
  "outline": [
    { "heading": "Faith begins with a word from God", "verses": "Romans 10:17", "notes": "Preacher notes stay on the presenter screen." }
  ],
  "mediaUrl": ""
}
```
* **Field notes**
  - `status` is `draft`, `ready` or `preached` (defaults to `draft`).
  - `outline` is limited to 40 points; each `heading` and `verses` to 240
    characters and `notes` to 4000. These notes are for the presenter and are
    never published to the app.
* **Response**: `201 Created` with the sermon plan.

#### 7.6 Update, Publish & Delete a Sermon Outline
* **Endpoints**: `PATCH /api/v1/sermon-plans/:id`, `DELETE /api/v1/sermon-plans/:id`
* **Roles**: as above, campus-scoped
* **Patch Payload** (send only what changes): any of `title`, `series`,
  `scripture`, `bigIdea`, `preacher`, `date`, `status`, `outline`,
  `notes`, `mediaUrl`, and `publishedSermonId`.
* **Publishing**: the console marks a plan preached and links it to the sermon
  it published, so the message appears in the app's sermon archive:
```json
{ "status": "preached", "mediaUrl": "https://youtube.com/watch?v=VIDEO_ID", "publishedSermonId": "s_9d1f" }
```
* **Response**: `200 OK` with the updated plan; `{ "ok": true }` on delete.

#### 7.7 Self-Registration Creates the Intake Record
`POST /api/auth/register` (section 1) is the member-facing entry point. In one
transaction it now:
1. creates the member account and its directory record, seeded with a
   discipleship journey at **New Believer**;
2. files a `registrations` row with `source: "app"`, the campus the member
   chose, and the auto-assigned campus pastor;
3. opens an assimilation `followups` card (`source: "app"`,
   `registration_id` set) for that pastor.

The response is unchanged: `201 Created` `{ "token": "...", "user": { ... } }`
when no MFA is required.
