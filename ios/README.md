# Tweakdex companion app (milestone 9)

A SwiftUI app for iPhone and iPad (iOS 17+) on the same `/api/v1` API as the website.

- **Sign-in:** Supabase Auth with PKCE: an emailed sign-in link, or "Continue with GitHub" in a system
  sign-in sheet. The session lives in the Keychain (this device only). API calls send
  `Authorization: Bearer <access token>`; the server checks the private-site wall (`ALLOWED_EMAILS`),
  the role and Postgres RLS on every call.
- **Catalogue:** search with pagination, app profiles, version history with "Older versions".
- **Library:** saved apps; save or remove from the app page.
- **Updates:** alerts for new versions of saved apps, mark all read, a tab badge, and an optional
  background check (a few times a day) that posts local notifications.
- **Downloads:** "Get" appears only when the server says the distribution gate offers the package. The
  app asks the API for a five-minute link and hands it to the share sheet (for AltStore, SideStore or
  Files). The app never stores, signs or installs packages.

## Layout

- `TweakdexKit/`: Swift package with the models, PKCE, the Supabase Auth client, the API client and the
  update checker. No UIKit, so `swift test --package-path ios/TweakdexKit` runs on a Mac.
- `Tweakdex/`: the app target (SwiftUI views and `AppModel`).
- `project.yml`: XcodeGen spec. The `.xcodeproj` is generated, not committed.

## Build

```
brew install xcodegen
cp ios/Tweakdex/Config.local.xcconfig.example ios/Tweakdex/Config.local.xcconfig   # then fill it in
xcodegen generate --spec ios/project.yml
open ios/Tweakdex.xcodeproj
```

Sign with your own Apple ID in Xcode (a free account works for installing on your own device; it
expires after 7 days). No paid Apple Developer account is needed.

## Setup the app needs on the server side

1. Supabase > Authentication > URL Configuration > Redirect URLs: add `tweakdex://auth-callback`.
2. The site deployed at the address in `TWEAKDEX_API_BASE_URL`, with your email in `ALLOWED_EMAILS`.
3. For GitHub sign-in, the GitHub OAuth app configured in Supabase (see docs/07).
