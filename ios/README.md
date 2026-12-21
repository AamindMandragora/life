# Life for iPhone

A small native app: Life itself (the web app, signed in), plus a home-screen widget with today's date, points, what's due and what's next.

You don't build this yourself. GitHub Actions builds it on every push that touches `ios/` and publishes `Life.ipa` plus an AltStore/SideStore source to the `ios-latest` release.

**Install:** in Life, Settings → iPhone. Tap **Add to SideStore** (or AltStore), install Life from there, then tap **Connect the app**. Add the widget from the home screen.

Files: `project.yml` (XcodeGen), `App/` (the app), `Widget/` (the widget), `Shared/` (both).
