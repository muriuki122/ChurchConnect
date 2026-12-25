# Church Connect (Maximum Miracle Centre)

One platform, two experiences - one shared backend and database, so everything a
member does in the native app is instantly visible to staff in the web console.

| Audience | Product | Entry point |
| :--- | :--- | :--- |
| Members | **Church Connect** - installable Flutter/Dart app for Android and iOS containing the complete existing member web experience. | `mobile/` |
| Staff / admins | **Ministry Console** - web app for HQ, campus and ministry leaders. Dashboard, member database, giving, attendance, groups, rotas, follow-ups and communications. | `frontend/index.html` |

## Project layout

```text
frontend/        Browser application, PWA assets and styles
mobile/          Installable Church Connect member app (Flutter WebView shell)
backend/         Express API, database migrations and backend tests
shared/          Code used by both frontend and backend
scripts/         Build and local-operation scripts
docs/            API, deployment and integration documentation
tests/           Frontend and shared-code test suites
.github/         CI/deployment workflows
```

## Native member app vs office web console

- `mobile/` is the member product. It packages the complete existing member web
  experience in an installable Flutter/Dart application for Android and iOS.
  The original login and member interface are preserved exactly.
- `frontend/member.html` remains as the legacy browser/PWA member fallback. New
  member distribution should use the native APK/IPA from `mobile/`.
- `frontend/index.html` is the staff web console. Members who open it still only ever see
  the Church Connect mobile experience, never admin panels (role-based).
- The legacy `frontend/member.html` is generated from `frontend/index.html` so the two never
  drift - by `scripts/build-cf.mjs` on deploy, and by `npm run sync:member`
  for the local copy. Do not hand-edit `frontend/member.html`.
- Data syncs automatically: RSVPs, group join/leave, giving, pledges, prayer
  requests, serve sign-ups and announcement suggestions all go through the same
  API into Postgres, and appear in the console for staff.

## Members: install the native app

1. Build or download the APK from `mobile/build/app/outputs/flutter-apk/`.
2. Install it on the member's Android phone.
3. Sign in or create an account. New accounts are members only.

For iOS, open `mobile/ios/Runner.xcworkspace` in Xcode on macOS and build the IPA
using the church's Apple signing team. The legacy `/member.html` PWA remains
available as a fallback.

## Kids Zone (children's ministry)

Children meet their own bright, illustration-led area of the member app: a
**Church Connect Kids** banner on the Home screen (and a Kids Zone quick tile)
opens Story Books, Cartoons, Bible Verses and Games, each with its own kid-sized
navigation. Story books filter by Old/New Testament, children can star
favourites, verses drive a Verse of the Day, and Games includes a Bible quiz
built from the church's own memory verses.

Everything the children see is published by staff - nothing is hardcoded:

1. Sign in to the console as an HQ admin, campus admin or children's ministry
   leader.
2. Open **Kids Zone** (sidebar -> Children) and paste your links: a story book
   or cartoon link (YouTube, Vimeo, a video file or any page), a cover image if
   you have one, a caption, memory verses and games.
3. For a cartoon, choose **Publish as -> Cartoon** (or use **+ Add cartoon** in
   the Cartoons list), paste the video link and tap **Add cartoon to the kids
   app**.
4. To change or attach a cartoon link later, paste it beside the cartoon under
   **Published in the kids app** and tap **Save link**.
5. Save, then tap **Open the Kids tab** to see exactly what the children get.

The Kids tab in the app is read-only: staff make every change here in the web
console, and the app shows only the library the admin has published.

YouTube and Vimeo links play inside the app; any other link opens in its own
tab, so a dead embed can never trap a child on a blank player. Published
libraries live on the church record (`churches.kids_zone`), so every phone in
the church sees the same content (see `docs/api-documentation.md`, section 6).

### Offline playback

Kids can keep watching when the phone has no connection. In the web console,
add a direct `MP4`, `WebM` or audio-file link in **Offline video link** for a
story or cartoon. While online, the app downloads that file once into the
device's offline media store; the card then plays the saved copy when offline
(and shows a **Saved for offline** label). The player also has an explicit
**Save for offline** button so a member can retry or confirm the download.
The app caches the signed-in member and published Kids library with the media,
so a phone that launches with no network opens straight into the saved Kids
tab instead of being sent back to the login screen. A YouTube or Vimeo page
link cannot be downloaded, so pair it with an offline file link when children
need it without internet.

## New members: registering themselves from the app

Members sign themselves up in the app instead of the office keying in every
record. The sign-up form asks **which campus they attend** - it is required,
because that one answer is what tells the admin where the new member belongs.

The moment someone registers, the console shows it:

- **Dashboard**: a *New Registrations* card groups the week's intake by
  campus, so the office sees who joined and from where without opening a panel.
- **Growth -> Registrations**: the intake desk, listing every new member with
  their campus, the time they registered, whether they came from the app or the
  door, and the state of their follow-up (needs a pastor, assigned, contacted,
  welcomed, not proceeding). Walk-ins and phone calls are filed here too.
- **Automatic pastor assignment**: add each campus pastor on the **Staff** tab
  with a position such as *Branch Pastor*. Every registration is handed to the
  least-loaded pastor of that campus - the work spreads instead of piling on
  the senior pastor - and a follow-up card opens for them in the assimilation
  pipeline. **Welcome them** stamps the member record, starts their
  discipleship journey and closes the card.

### Discipleship: Growth -> Discipleship

Every member has a journey: **New Believer -> Baptised -> Foundations Class ->
Small Group -> Serving -> Discipling Others**. The panel shows how many people
sit at each stage, lets staff move someone on a step, name the person walking
with them, and record notes. Members who have no mentor yet float to the top as
a to-do list, and the member reads their own track - current stage, next step
and mentor - on the app Profile tab.

### Sermon Studio: Ministry -> Sermon Studio

Sermon presentations are the pastor's tool. A pastor prepares the outline in
the studio (title, series, scripture, big idea, one point per slide with
supporting verses and private preacher notes), taps **Present** on Sunday for a
full-screen presenter view driven by the arrow keys, then pastes the recording
link and **Publishes** the message into the app's sermon archive. Preacher
notes stay on the presenter's screen and are never sent to the app.

Pastors hold the ministry-leader role, which is one of the roles admitted to
the Growth and Sermon Studio tabs alongside HQ and campus admins. Members never
see them (see `docs/api-documentation.md`, section 7).

## Demo accounts (password is `grace` for all)

| Role | Email |
| :--- | :--- |
| HQ admin | `admin@maximummiracle.org` |
| Campus admin | `kawangware@maximummiracle.org` |
| Ministry leader | `worship@maximummiracle.org` |
| Member | `john@maximummiracle.org` |

## Local run

Everything runs from this `Church/` folder, and there is only **one** server:
it serves the app **and** the API on port 4000.

| Command | What it does |
| :--- | :--- |
| `npm start` | Starts the server - frontend and backend together - on `http://localhost:4000`. Frees port 4000 first if an older copy is still running. |
| `npm run backend` | Same as `npm start`. |
| `npm run dev` | Server in watch mode, for editing server code. |
| `scripts/windows/START-CLEAN.bat` | Double-click: stops anything on port 4000, then starts the server. |
| `scripts/windows/START-APP.bat` | Double-click: starts the server and opens the app in the browser. |

There is no separate frontend process to start. The frontend is static files
(`frontend/index.html`, `frontend/app.js`, `frontend/styles.css`, `frontend/js/`)
served by that same server, and `frontend/js/config.js` redirects any other
local port to 4000 so API calls stay same-origin. The staff console is `/`,
the member app is `/member.html`.

- Requires the Postgres/Neon database configured under `backend/.env`
  (see `backend/.env.example`).

### Native member app

The Flutter member app has its own project and dependencies:

```powershell
cd mobile
flutter pub get
flutter run
```

See `mobile/README.md` for physical-phone API addresses, M-Pesa behavior,
release builds and signing notes.

## Deploy

- Cloudflare Pages: `npm run build` then deploy `dist/` (GitHub Actions does
  this automatically from `main`). The build regenerates `member.html` from
  `index.html`. Full instructions are in `docs/CLOUDFLARE.md`; the Windows
  one-click deploy is `scripts/windows/DEPLOY-CF.bat`.
