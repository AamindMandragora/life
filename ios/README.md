# Life for iPhone

A small native app: Life itself (the web app, signed in), plus ten home-screen widgets, each in small, medium and large: Today, To do (tick tasks off on the widget), Up next, Calendar (month grid in large), Points, Big goals, Habits, Scoreboard, A page (pick one, like school) and Birthdays. Some also go on the lock screen. They all read `GET /api/widget`.

You don't build this yourself. GitHub Actions builds it on every push that touches `ios/` and publishes `Life.ipa` plus an AltStore/SideStore source to the `ios-latest` release.

**Install:** in Life, Settings → iPhone. Tap **Add to SideStore** (or AltStore), install Life from there, then tap **Connect the app**. Add the widget from the home screen.

Files: `project.yml` (XcodeGen), `App/` (the app), `Widget/` (the widget), `Shared/` (both).
