# Church Connect Member App

This is the installable Church Connect member application for Android and iOS.
It is built with Flutter/Dart and displays the complete existing member web app
from `frontend/member.html` inside a full-screen app shell. The login screen,
home feed, scripture, sermons, giving, history, Kids Zone, projects, serving,
prayer and profile therefore stay identical to the web version.

## What is included

- The complete member web application, with the same design and screens
- The original web sign-in and registration design
- Member home, announcements, sermons and scripture
- Giving, pledge history, M-Pesa and church projects
- Events, RSVP, serving, small groups and prayer
- Kids Zone, profile, discipleship and care messages

Staff and administrator accounts are deliberately refused by this app. They
continue to use the separate ministry web console.

## Configure the app URL

The app loads the complete member web application from `member.html`.
Development defaults are:

- Android emulator: `http://10.0.2.2:4000/member.html`
- iOS simulator: `http://127.0.0.1:4000/member.html`

For a physical phone connected by USB, run `adb reverse tcp:4000 tcp:4000` and
build the app with `WEB_APP_URL=http://127.0.0.1:4000/member.html`.

For a deployed app, pass the public HTTPS address:

```powershell
flutter run --dart-define=WEB_APP_URL=http://127.0.0.1:4000/member.html
flutter build apk --release --dart-define=WEB_APP_URL=https://church.example.com/member.html
```

The URL must include `member.html`. A physical phone cannot use `localhost`
without USB forwarding; otherwise use the computer's LAN address or deployed
HTTPS URL.

## Run

```powershell
cd mobile
flutter pub get
flutter run
```

Build an installable APK for the deployed member web app:

```powershell
flutter build apk --release --dart-define=WEB_APP_URL=https://church.example.com/member.html
```

The APK is written to `build/app/outputs/flutter-apk/app-release.apk`.

## Verify

```powershell
flutter analyze
flutter test
```

On Windows, if the repository path contains an apostrophe (as `caro's project`
does), Flutter's test harness can fail while generating its temporary listener.
Run tests through an apostrophe-free junction if that happens.

## Release signing

The generated Android project currently uses Flutter's debug signing
configuration for release builds so it can be tested immediately. Before
publishing to Google Play, create a private upload keystore and configure a
release `signingConfig` in `android/app/build.gradle.kts`.
