# LiftScroller

A community app for fitness enthusiasts. It works in any browser, and people can install it on their phone's home screen.

**First time? Follow [SETUP.md](SETUP.md).**

## Features
- **Accounts:**
  - Sign up with email, password and username, with email confirmation.
  - Log in and out, and reset a forgotten password.
  - Delete your own account.
- **Posts:** three kinds.
  - **Text:** tips, questions and check-ins.
  - **Workouts:** exercises with sets × reps × weight, or cardio minutes and distance. A workout can be imported from a **Fitness Quest** backup file.
  - **PRs:** a highlighted "New PR" card with the estimated one-rep max.
- **Likes and comments:** a like (thumbs up) on posts and comments. New comments appear live.
- **Feed:** Everyone or Following tabs, with live "new posts" alerts.
- **Profiles:** bio, stats, follow and unfollow.
- **Groups:** create, join or leave a group, with group feeds and member lists.
- **Challenges:** e.g. "12 workouts in December". Join, tag your workout posts to count them, and see a progress bar and leaderboard.
- **Notifications:** for comments, likes, new followers and challenge joins. The unread badge updates live.
- **Safety:**
  - Report posts, comments and users.
  - Block users, which hides content both ways.
  - The admin Moderation page can remove content or ban users.
  - Built-in rate limits.
- **Light and dark mode.** A phone layout with a bottom tab bar, and a desktop layout with a sidebar.
- **Installable (PWA),** with an offline app shell.

## How it's built
- Plain HTML, CSS and JavaScript modules, with no build step.
- [Supabase](https://supabase.com) provides accounts, the Postgres database and live updates.
  - All security rules live in the database (row-level security), in `supabase/schema.sql`.
  - The website only holds the public anon key.

| Path | What it is |
|---|---|
| `index.html` | App shell |
| `css/app.css` | All styles (light and dark themes) |
| `js/config.js` | **Your Supabase URL and key, and the app name** |
| `js/app.js` | Navigation, routes and startup |
| `js/api.js` | Every database query |
| `js/components.js` | Post cards, reactions, comments, workout and PR display |
| `js/views/` | One file per screen |
| `supabase/schema.sql` | Tables, security rules, triggers and views (run once in Supabase) |
| `sw.js`, `manifest.webmanifest`, `icons/` | Install-as-app support |
| `start.cmd`, `serve.ps1` | Local test server: double-click `start.cmd` (`http://localhost:5500`) |
