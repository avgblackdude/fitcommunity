# Setting up LiftScroller

Setup takes about 15 minutes. Everything here runs on free plans.

## 1. Create the database (Supabase)
1. Go to https://supabase.com and sign up. Signing in with your GitHub account works.
2. Click **New project**.
   - Give it a name and a strong database password, and save the password somewhere safe.
   - Pick the region closest to your users.
   - Wait about 2 minutes while it sets up.
3. In the left menu, open **SQL Editor**, then **New query**.
4. Open `supabase/schema.sql` from this folder, copy **all** of it, paste it into the editor, and click **Run**. You should see "Success. No rows returned".
   - Run it only **once**. Running it again will show "already exists" errors.
   - **Set up the database before the Train/rank feature was added?** Also run `supabase/migrations/002_workout_log.sql` once the same way. It adds the workout log and copies in workouts you had already posted. It is safe to run again.
   - **Then run `supabase/migrations/003_day_log.sql`** the same way. It switches the log to one entry per day (the calendar view) and merges any days that had several workouts. It is also safe to run again.
   - **Then run `supabase/migrations/004_social_cards.sql`** the same way. It powers the "Trained today" row on the Social tab. It is also safe to run again.
   - `supabase/migrations/005_gyms.sql` is **no longer needed**: it was for the Gyms tab, which has been removed. If you already ran it, leave it as is.
   - **Then run `supabase/migrations/006_bodyweight.sql`** the same way. It adds bodyweight logging (Personal › Training) and the bodyweight chart in Personal › Tracking. It is also safe to run again.
   - **Then run these four, in order, the same way.** Each one is safe to run again.
     - `supabase/migrations/008_weekly_goal.sql` adds the weekly goal and streak (Training, Profile, Settings).
     - `supabase/migrations/009_recap.sql` lets you share the weekly recap card to the feed.
     - `supabase/migrations/010_team_challenges.sql` adds team challenges: sessions, total volume, or one lift.
     - `supabase/migrations/011_form_checks.sql` adds form-check video posts in groups. It creates the private Storage bucket `form-checks`, with a 50 MB limit and MP4/MOV/WebM only.
     - `supabase/migrations/012_likes_only.sql` replaces the emoji reactions with a single like (thumbs up). Existing reactions become likes. **Until it's run, new likes fail.**
     - `supabase/migrations/013_username_login.sql` lets people log in with **username + password** (emails stay private; 10 wrong tries pause that username for 15 minutes). **Until it's run, logging in fails.**
      - `supabase/migrations/014_username_rules.sql` bans words in usernames and all-number usernames. Edit the list any time in **Table Editor → banned_username_words**: `word` = lowercase letters; `anywhere` = true blocks it anywhere in a name, false blocks it only on its own (use false for short words that hide inside normal names, like "ass" in "glass"). Underscores and number swaps (0→o 1→i 3→e 4→a 5→s 7→t 8→b) are caught. Existing accounts aren't changed; list ones that break the rules with `select username from profiles where public.username_problem(username) is not null;`
     - `supabase/migrations/015_custom_exercises.sql` lets people save **their own exercises** (name + body part) to the exercise picker. Until it's run, the picker still works but custom exercises aren't remembered.
     - `supabase/migrations/016_photos_engagement.sql` adds **profile photos** (public Storage bucket `avatars`, 2 MB JPEG, cropped to a square in the browser; no photo = stick figure; admins can remove a photo from the profile's ⋯ menu) and the hidden **engagement score** behind Explore's **Top** sort: over the last 30 days, profile photo +2, workout posted +2, like received +10, comment received +4. Until it's run, uploading a photo fails and Top sorts like Newest.
     - `supabase/migrations/017_private_totals.sql` makes the profile totals (All-time workouts, Followers, Following) **private**: only you and people who follow you can see them. Everyone else sees "Follow to see their totals". It also stops users from reading other people's follow lists directly. Until it's run, the totals are visible to everyone.
     - `supabase/migrations/018_private_profiles.sql` adds **private profiles** (Settings › Privacy). A private account only has the Personal tab. It can't post, like, comment, follow or join groups, and the database enforces this too. It isn't searchable and nobody can follow it. Going private removes all of its follows both ways, so going public again starts at 0 followers and 0 following. Old posts stay visible. Until it's run, the Privacy button shows "run migration 018".
    - `supabase/migrations/019_fix_private_guard.sql` fixes a bug in 018 that made posting, commenting, liking and joining groups fail with `record "new" has no field "followee_id"`. Run it right after 018.
    - `supabase/migrations/020_bookmarks.sql`: "Follow" is now called **Bookmark** (existing follows become bookmarks). Profiles show **Shared Workouts** and **Bookmarks** to everyone signed in. Until it's run, both numbers show 0.
   - PR detection and the "Do this workout" button need no migration.

## 2. Connect the app to it
1. In Supabase, go to **Project Settings → API**. On newer dashboards, use the **Connect** button at the top instead.
2. Copy the **Project URL** and the **anon / publishable** key.
3. Open `js/config.js` in Notepad and paste them in:
   ```js
   export const SUPABASE_URL = "https://abcdefgh.supabase.co";
   export const SUPABASE_ANON_KEY = "eyJhbGciOi...";
   ```
   **Never** paste the `service_role` or secret key into the website.

## 3. Allow your web addresses to log in
In Supabase, go to **Authentication → URL Configuration**:
- **Site URL:** `http://localhost:5500` for now. Change it to your real web address once the app is published (step 6).
- **Redirect URLs:** add `http://localhost:5500` and, later, your published address. For GitHub Pages that looks like `https://YOUR-NAME.github.io/fitcommunity/`.

These are the addresses that confirmation and password-reset emails send people back to.

## 4. Try it on your computer
1. Double-click `start.cmd` in this folder. A black window opens (keep it open) and your browser opens http://localhost:5500.
   - If port 5500 is taken by another program, the window shows the port it used instead. Add that address to Supabase's Redirect URLs too.
2. Click **Create free account**, then confirm your email from the link Supabase sends.
3. Log in and make a post.

To test comments, reactions and notifications, make a **second account**. Use a different email, in a private or incognito window.

## 5. Make yourself the admin
In Supabase's **SQL Editor**, run this with your username:
```sql
update public.profiles set is_admin = true where username = 'your_username';
```
Reload the app. A **Moderation** page appears, where you review reports, remove content and ban users.

## 6. Put it online (so it works on phones)
**GitHub Pages (free):**
1. In GitHub Desktop, choose **File → Add local repository** and pick this `fitcommunity` folder. Create a repository, then **Publish repository**.
   - Untick "Keep this code private". Free GitHub Pages needs a public repo.
   - This is safe: the anon key is designed to be public, and the database rules protect the data.
2. On github.com, open the repo → **Settings → Pages**. Under "Branch", pick `main` and `/ (root)`, then **Save**.
3. After a minute, your app is live at `https://YOUR-NAME.github.io/fitcommunity/`.
4. Add that address to Supabase's **Site URL** and **Redirect URLs** (step 3).

**Netlify Drop (alternative):** drag the `fitcommunity` folder onto https://app.netlify.com/drop, then add the address it gives you to Supabase.

## 7. Install on a phone
Open your published address on the phone:
- **iPhone (Safari):** tap Share → **Add to Home Screen**.
- **Android (Chrome):** tap ⋮ → **Install app** (or **Add to Home screen**).

## Good to know
- **Email limits:** Supabase's built-in email sender only allows a few emails per hour, which is fine for testing. Before a real launch, add your own email provider under **Authentication → Emails → SMTP Settings**. Resend, Postmark and SendGrid all have free tiers.
- **Anti-spam limits** are built into the database:
  - 5 posts per 10 minutes
  - 30 comments per 10 minutes
  - 10 reports per day
  - 3 new groups per day
  - Workout days can be added or edited for the last 7 days only

  To change them, edit `enforce_rate_limit` in `schema.sql` and re-run just that function in the SQL Editor.
- **Exercises:** the exercise list and body-part colors are in `js/exercises.js`.
- **Renaming the app:** change `APP_NAME` in `js/config.js`, the `name` and `short_name` in `manifest.webmanifest`, and `<title>` in `index.html`.
- **After you change any files** on a live site, bump `CACHE` in `sw.js` (e.g. `fc-shell-v2`) so installed copies pick up the update.
