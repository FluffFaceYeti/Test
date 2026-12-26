# Setting up your FFY Web Giveaway

Your own giveaway page where viewers spend points on tickets, even while you're offline. Free, about 15 minutes, and you only do it once.

You'll need free accounts on **GitHub** and **Supabase**, your Twitch, and **Streamer.bot**. Points come from FFY Points in Streamer.bot: viewers earn them while you're live, and spend them on the site while you're offline. Keep a notepad handy for the bits marked 📝.

### 👉 [Open the setup helper](https://flufffaceyeti.github.io/FFYGiveaway/setup.html?new)
Keep it open in another tab. Do steps 1 to 3 below, then the helper does the rest with copy buttons.

---

### 1. Get your copy
Click **[Make my own copy](https://github.com/new?template_name=FFYGiveaway&template_owner=FluffFaceYeti)**. Name it `giveaway`, set it to **Public**, and click **Create repository**.

### 2. Turn it into a website
In your copy, go to **Settings > Pages** and choose **Deploy from a branch**, **main** and **/docs**, then **Save**. After a minute it shows your 📝 **site address**, like `https://yourname.github.io/giveaway/`. Capitals matter.

### 3. Make a Supabase project
On [supabase.com](https://supabase.com), click **New project**. For **Region**, pick the one closest to you and your viewers (like **London** in the UK). You can't change it later, and a faraway one makes your page slower. When it's ready, copy your 📝 **Supabase address** from **Project Settings > API > Project URL** (it ends in `.supabase.co`).

### 4. Open the setup helper
Open the **[setup helper](https://flufffaceyeti.github.io/FFYGiveaway/setup.html?new)** and fill in your details. Your own copy has it too, at your site address + `setup.html`. It writes everything else for you, with copy buttons and links. Just work down its boxes:

1. **Database:** copy the code, open the SQL editor, paste and click **Run**.
2. **Twitch app:** at [dev.twitch.tv/console](https://dev.twitch.tv/console), register an app with the redirect URLs it gives you. Put the 📝 **Client ID** into the helper, then click **New Secret** and keep the 📝 **Client Secret** private.
3. **config.js:** copy it, open it on GitHub, replace everything and click **Commit changes**.
4. **Function:** make a new Edge Function and, **before you deploy it**, change its name to `web-giveaway`. Supabase gives it a random name like `quick-processor`, and renaming it afterwards doesn't change its address. Paste the code in, deploy it, then turn **off Verify JWT**. Don't skip that bit.
5. **Secrets:** add the three it lists. You paste the Client Secret in yourself.

### 5. Open your control page 🎉
Go to your site address + `control.html` and log in with Twitch. Click **Connect Twitch**, then **Test chat**.

Under **Points**, copy the link and open the Points Builder from the control page (it's your site address + `points-builder.html`). Paste the link into **Web Giveaway link**, make the import and import it into Streamer.bot. Use this builder, not the normal FFY Points one, because only this one has the link. If you already use FFY Points, your points are kept. It also adds `!tickets`, so viewers can buy tickets from chat: `!tickets 5` or `!tickets max`.

Streamer.bot sends everyone's balance to the site every few minutes while you're live, and once more when you go offline. Tickets bought on the site come off their balance in Streamer.bot next time it sends.

### 6. Add the overlay to OBS
Copy the overlay link and add it as a **Browser Source** at 1920×1080. It's invisible until someone wins, so click **Show a test winner** to check it.

### 7. Go!
Set your look, start a giveaway, and share your site address. Draw the winner from the control page whenever you're ready, and your phone works too.

---

### Your images
Upload whatever you have, up to 40 MB. The control page crops and shrinks it in your browser before it's sent, so your page loads fast and uses less of your Supabase free allowance.

| Image | Best size | What gets cropped | Aims for under |
|---|---|---|---|
| Banner | 1600 × 300 | Keeps a strip from the middle | 200 KB |
| Profile picture | 400 × 400 | Keeps a square from the middle | 100 KB |
| Background image | 1920 × 1080 | Tall images keep the top | 300 KB |
| Prize image | 1200 × 600 | Tall images keep a square from the middle | 200 KB |
| Points icon | 64 × 64 | Nothing, only shrunk | 20 KB |

- See-through backgrounds are kept.
- **Animated** images are kept as they are, and can be up to 3 MB. Keep them small, because every viewer downloads them.
- Want a different part of the picture? Crop it yourself before uploading.
- Images you uploaded before this update aren't shrunk until you upload them again.

### Using your own domain (optional)
Add a **CNAME** record named `giveaway` pointing to `yourname.github.io`. Then put `giveaway.yourname.com` in **Settings > Pages > Custom domain** and tick **Enforce HTTPS** once it's ready. Put the domain into the setup helper and add the extra redirect URL it shows to your Twitch app.

### Making it faster
- **Upload your images again** if you added them before they were shrunk for you.
- **Add your region.** In Supabase, find it under **Project Settings > General** (like `eu-west-2`). Put it in the setup helper, copy the new `config.js` and commit it. Not every region can be used, and the helper tells you.
- **Project in a faraway region?** A project can't change region, so you'd make a new one:
  1. Wait until no giveaway is running. Open Streamer.bot and go live with it once, so tickets already bought come off everyone's points.
  2. Make a new Supabase project in a close region, and go through the setup helper again with its address (steps 1 to 5). Use the same Twitch app, and add the new **Connect Twitch** redirect URL.
  3. On your control page, click **Connect Twitch**, upload your images, set your colours and copy the new **OBS overlay** link into OBS.
  4. Copy the new link from **Points** into the Points Builder, load your settings, make the import and import it into Streamer.bot.
  5. Go live once and check **Last update from Streamer.bot** shows on your control page **before** you start a giveaway. It can take up to an hour of being live for everyone's points to appear.
  6. Past giveaways aren't moved. Delete the old project once you're happy.

### Stuck?
- **"Almost there":** finish the setup helper (step 4). After committing config.js, give GitHub a minute.
- **"There isn't a GitHub Pages site here":** check the capitals and the /docs setting, or wait a minute.
- **"Supabase is blocking the giveaway":** turn off Verify JWT (step 4).
- **"redirect_mismatch" or "redirect_uri does not match":** your Twitch redirect URLs must match exactly. If it happens when you click **Connect Twitch**, the Supabase one (ending `/functions/v1/web-giveaway`) is missing. Click **Save** at the bottom of the Twitch page after adding it.
- **"Requested function was not found":** the function's address doesn't end in `/web-giveaway`. Make it again and name it before deploying (step 4).
- **Still showing an old error after fixing something:** press **Ctrl + F5**. Your browser can hang on to old settings for up to 10 minutes.
- **"The database needs the latest update":** copy `setup.sql` into the Supabase SQL Editor and click **Run** (always safe).
- **"Twitch login failed":** make a new secret and paste it into Supabase again.
- **Overlay is empty:** that's normal until a winner is drawn.
- **Page can't reach the server:** free Supabase projects nap after a week. Open it and click **Restore**.

Still stuck? Send FluffFaceYeti a screenshot.

### Updating
Copy the new files into your copy, but keep your own `config.js`. If the update says so, redeploy `index.ts` or run `setup.sql` again (always safe). Chat tickets (`!tickets`) need the newest `index.ts` deployed.

**Speed update:** do it while you're offline, in this order, or your page shows an error in between.
1. Run `setup.sql` again in the Supabase SQL Editor.
2. Open Edge Functions > `web-giveaway` > Code, replace it all with the new `index.ts` and deploy. Check **Verify JWT** is still off.
3. Replace the files in `docs`, including the new `images.js`. Keep your own `config.js` and `CNAME`.
4. Upload your banner and other images again so they get shrunk.

Your points, entries, giveaways and settings all stay, and your Points Builder import still works.

**Used "This website" for points before?** That option is gone, and points now always come from Streamer.bot. Redeploy `index.ts` and run `setup.sql` again, which also switches off the old every-minute points timer. Then set up the Points Builder (step 5). Points viewers earned on the website aren't moved over to Streamer.bot.

---

### Disclaimer
**I (FluffFaceYeti) am not responsible if you go over your Supabase free limit and get charged.** Your giveaway runs on your own Supabase account, so any bill from Supabase is yours to pay.

Supabase says it doesn't charge on the Free plan. If you move to a paid plan (like Pro), going over what the plan includes can cost you money. I (FluffFaceYeti) am also not responsible for paused projects, lost data or anything else that happens because of your Supabase usage.

#### The Free plan limits
These were the limits when this guide was written. Supabase can change them, so check [their pricing page](https://supabase.com/pricing).

| Limit | Free plan | What uses it here |
|---|---|---|
| Edge Function calls | 500,000 a month | Every time a page talks to your giveaway |
| Cached egress (data downloaded) | 5 GB a month | Your images, each time someone opens your page |
| Egress | 5 GB a month | Giveaway info sent to pages |
| File storage | 1 GB | Your uploaded images |
| Database | 500 MB | Points, tickets and giveaways. Text is tiny, so you won't get near this |
| Inactivity | Paused after 1 week | Open the project and click **Restore** to wake it up |

#### What that looks like
**Edge Function calls** are the one to watch:
- Streamer.bot sends points every 3 minutes, only while you're live: **20 an hour**. Streaming 4 hours a day for a month is about **2,400**. Nothing runs for points while you're offline.
- The OBS overlay checks every 5 seconds while OBS is open: **720 an hour**. Streaming 4 hours a day for a month is about **86,000**. **Leaving OBS open all day, every day uses about 525,000 a month, which is more than the whole limit on its own.** Close OBS when you're done, or tick **Shutdown source when not visible** on the overlay's Browser Source (keep it in your scene when you draw).
- Your control page checks every 15 seconds while it's open: **240 an hour**.
- Each viewer with your giveaway page open uses **120 an hour**. 100 viewers looking for 5 minutes each is about **1,000**.

**Data downloaded** mostly comes from your images:
- A **2 MB** banner uses up the 5 GB after about **2,500** page visits.
- The same banner shrunk to **150 KB** lasts for about **33,000** visits. The control page does that for you, see [Your images](#your-images).

Check how much you've used at any time under **Usage** in your Supabase dashboard.
