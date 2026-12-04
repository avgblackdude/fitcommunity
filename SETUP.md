# Setting up FitCommunity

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

  To change them, edit `enforce_rate_limit` in `schema.sql` and re-run just that function in the SQL Editor.
- **Renaming the app:** change `APP_NAME` in `js/config.js`, the `name` and `short_name` in `manifest.webmanifest`, and `<title>` in `index.html`.
- **After you change any files** on a live site, bump `CACHE` in `sw.js` (e.g. `fc-shell-v2`) so installed copies pick up the update.
