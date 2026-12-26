# FFY Web Giveaway

Your very own giveaway website. Viewers pop over, log in with Twitch and spend their points on tickets, even when you're offline, asleep or on holiday. Then you draw the winner live on stream with confetti.

- **Open all the time.** Run a giveaway for a day, a week or a month, and people can enter whenever suits them.
- **Uses your FFY Points.** Viewers earn points in Streamer.bot while you're live, and spend them on the site while you're offline. Their balance stays the same in both places.
- **Enter from chat too.** Viewers can type `!tickets 5` (or `!tickets max`) in chat while you're live, and the site handles the rest when you're offline.
- **Your control page** starts giveaways, sets a draw date, shows who's in, and draws, redraws or cancels with everyone's points refunded. It works on your phone too.
- **Chat knows what's going on.** Messages go out when a giveaway starts and when someone wins, and for every entry too if you like.
- **A winner overlay** for OBS, with confetti and their chance of winning.
- **Make it yours:** your banner, profile picture, background, colours, and your own name and icon for points. Big images are cropped and shrunk for you.
- **Your own web address.** Got a domain? Point something like `giveaway.yoursite.com` at it instead of the GitHub address. The [setup guide](SETUP.md#using-your-own-domain-optional) shows you how.

It's completely free. Everything runs on your own GitHub Pages and your own free Supabase project, so nobody else holds your viewers' points.

> **Disclaimer:** I (FluffFaceYeti) am not responsible if you go over your Supabase free limit and get charged. It runs on your own Supabase account, so any bill from Supabase is yours. The [setup guide](SETUP.md#disclaimer) lists the free limits, with examples of what uses them.

### 👉 [Set it up](SETUP.md)

About 15 minutes, no coding, just copying and pasting.

---

## What's in here

You don't need to touch any of this yourself. The setup guide tells you what to copy where.

| Folder | What it is |
|---|---|
| `docs/` | The website itself: the page viewers see, your control page, the OBS overlay, the setup helper, and a Points Builder for FFY Points with the link to your site. GitHub Pages shows this folder. |
| `supabase/setup.sql` | The database. You run it once in Supabase. |
| `supabase/functions/web-giveaway/` | The bit that runs behind the scenes. You paste it into Supabase. |
