const CLIENT_ID = Deno.env.get("TWITCH_CLIENT_ID") || "";
const CLIENT_SECRET = Deno.env.get("TWITCH_CLIENT_SECRET") || "";
const CHANNEL = (Deno.env.get("TWITCH_CHANNEL") || "").trim().toLowerCase().replace(/^[#@]/, "");
const SB_URL = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const FN_URL = `${SB_URL}/functions/v1/web-giveaway`;
const BUCKET = "web-giveaway";
const SCOPES = ["user:write:chat"];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, x-client-info, apikey",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const fail = (error: string, status = 400, extra: Record<string, unknown> = {}) => json({ ok: false, error, ...extra }, status);

type Row = Record<string, any>;

class OldDatabase extends Error {}

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

function later(job: Promise<unknown>) {
  const safe = job.catch((err) => console.error(err));
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(safe);
}

async function db(path: string, init: RequestInit = {}) {
  const res = await fetch(`${SB_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SB_KEY,
      Authorization: `Bearer ${SB_KEY}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  if (!res.ok) {
    const message = `Database ${res.status}: ${await res.text()}`;
    if (res.status === 404 && message.includes("PGRST202")) throw new OldDatabase(message);
    throw new Error(message);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const rpc = (name: string, args: Row) => db(`rpc/${name}`, { method: "POST", body: JSON.stringify(args) });

async function getConfig(): Promise<Row> {
  const rows = await db("wg_config?id=eq.1&select=*");
  if (!rows?.[0]) throw new Error("wg_config is empty. Run setup.sql again.");
  return rows[0];
}

const saveConfig = (patch: Row) =>
  db("wg_config?id=eq.1", { method: "PATCH", body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }) });

let appToken = { token: "", expires: 0 };

async function getAppToken(force = false) {
  if (!force && appToken.token && Date.now() < appToken.expires) return appToken.token;
  const res = await fetch("https://id.twitch.tv/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: "client_credentials" }),
  });
  if (!res.ok) throw new Error(`Twitch app token ${res.status}: ${await res.text()}`);
  const data = await res.json();
  appToken = { token: data.access_token, expires: Date.now() + (data.expires_in - 300) * 1000 };
  return appToken.token;
}

async function helixApp(path: string, retry = true): Promise<Response> {
  const res = await fetch(`https://api.twitch.tv/helix/${path}`, {
    headers: { "Client-Id": CLIENT_ID, Authorization: `Bearer ${await getAppToken()}` },
  });
  if (res.status === 401 && retry) {
    await getAppToken(true);
    return helixApp(path, false);
  }
  return res;
}

async function streamerToken(cfg: Row, force = false): Promise<string | null> {
  if (!cfg.refresh_token) return null;
  if (!force && cfg.access_token && cfg.token_expires && Date.parse(cfg.token_expires) - Date.now() > 120000) {
    return cfg.access_token;
  }
  const res = await fetch("https://id.twitch.tv/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      grant_type: "refresh_token",
      refresh_token: cfg.refresh_token,
    }),
  });
  if (!res.ok) {
    console.error("Token refresh failed", res.status, await res.text());
    if (res.status === 400 || res.status === 401) {
      await saveConfig({ access_token: null, refresh_token: null, token_expires: null });
      cfg.refresh_token = null;
    }
    return null;
  }
  const data = await res.json();
  cfg.access_token = data.access_token;
  cfg.refresh_token = data.refresh_token || cfg.refresh_token;
  cfg.token_expires = new Date(Date.now() + (data.expires_in || 3600) * 1000).toISOString();
  await saveConfig({ access_token: cfg.access_token, refresh_token: cfg.refresh_token, token_expires: cfg.token_expires });
  return cfg.access_token;
}

async function helixUser(cfg: Row, path: string, init: RequestInit = {}, retry = true): Promise<Response | null> {
  const token = await streamerToken(cfg, !retry);
  if (!token) return null;
  const res = await fetch(`https://api.twitch.tv/helix/${path}`, {
    ...init,
    headers: { "Client-Id": CLIENT_ID, Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  if (res.status === 401 && retry) return helixUser(cfg, path, init, false);
  return res;
}

async function sendChat(cfg: Row, message: string) {
  if (!cfg.channel_id) return false;
  try {
    const res = await helixUser(cfg, "chat/messages", {
      method: "POST",
      body: JSON.stringify({ broadcaster_id: cfg.channel_id, sender_id: cfg.channel_id, message: message.slice(0, 480) }),
    });
    if (!res) return false;
    if (!res.ok) console.error("Chat message failed", res.status, await res.text());
    return res.ok;
  } catch (err) {
    console.error("Chat message failed", err);
    return false;
  }
}

const seen = new Map<string, { info: { login: string; user_id: string }; until: number }>();

async function whoIs(token: unknown) {
  if (typeof token !== "string" || token.length < 10 || token.length > 200) return null;
  const hit = seen.get(token);
  if (hit && hit.until > Date.now()) return hit.info;
  const res = await fetch("https://id.twitch.tv/oauth2/validate", { headers: { Authorization: `OAuth ${token}` } });
  if (!res.ok) return null;
  const data = await res.json();
  if (data.client_id !== CLIENT_ID || !data.user_id) return null;
  const info = { login: String(data.login).toLowerCase(), user_id: String(data.user_id) };
  if (seen.size > 500) seen.clear();
  seen.set(token, { info, until: Date.now() + 300000 });
  return info;
}

const DEFAULT_PAGE = {
  points_name: "Points",
  points_icon: "",
  about: "",
  accent: "#1fb5ec",
  background: "#0c0d10",
  banner: "",
  avatar: "",
  background_image: "",
  chat_start: true,
  chat_entry: false,
  chat_winner: true,
  site_url: "",
  points_source: "streamerbot",
};

type Page = typeof DEFAULT_PAGE;

const pageOf = (cfg: Row): Page => {
  const p = { ...DEFAULT_PAGE, ...(cfg.page || {}), points_source: "streamerbot" };
  if (String(p.accent).toLowerCase() === "#4a7bf7") p.accent = DEFAULT_PAGE.accent;
  return p;
};

const isColor = (v: unknown) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
const isUrl = (v: unknown) => typeof v === "string" && v.length <= 500 && /^https:\/\/[^\s"'()<>\\]+$/.test(v);
const text = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
const num = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

function cleanPage(input: Row, current: Page): Page {
  const p = { ...current };
  if ("points_name" in input) p.points_name = text(input.points_name, 20) || "Points";
  if ("about" in input) p.about = text(input.about, 300);
  if ("accent" in input && isColor(input.accent)) p.accent = input.accent;
  if ("background" in input && isColor(input.background)) p.background = input.background;
  for (const k of ["banner", "avatar", "background_image", "points_icon"] as const) {
    if (k in input) p[k] = isUrl(input[k]) ? input[k] : "";
  }
  for (const k of ["chat_start", "chat_entry", "chat_winner"] as const) {
    if (k in input) p[k] = input[k] === true;
  }
  if ("site_url" in input && isUrl(input.site_url)) p.site_url = input.site_url;
  return p;
}

function publicPage(cfg: Row) {
  const p = pageOf(cfg);
  const info = (cfg.sb_info || {}) as Row;
  return {
    channel: { login: cfg.channel_login || CHANNEL, name: cfg.channel_name || CHANNEL, image: cfg.channel_image || "" },
    page: {
      points_source: p.points_source,
      points_name: info.points_name ? text(info.points_name, 30) : p.points_name,
      points_icon: p.points_icon,
      earn_amount: Math.max(0, Number(info.lurk_points) || 0),
      earn_minutes: Math.max(1, Number(info.lurk_minutes) || 1),
      chat_points: Math.max(0, Number(info.chat_points) || 0),
      about: p.about, accent: p.accent, background: p.background,
      banner: p.banner, avatar: p.avatar, background_image: p.background_image,
    },
  };
}

const GIVEAWAY_FIELDS = "id,title,description,prize_image,ticket_cost,max_tickets,draw_at,status,winner_name,winner_tickets,total_tickets,created_at,drawn_at";

async function currentGiveaway(): Promise<Row | null> {
  const rows = await db(`wg_giveaways?status=in.(open,drawn)&select=${GIVEAWAY_FIELDS}&order=created_at.desc&limit=1`);
  return rows?.[0] || null;
}

type Who = { login: string; user_id: string };

const infoArgs = (who: Who | null) => ({ p_user: who?.user_id ?? null, p_login: who?.login ?? null });

function infoReply(d: Row, extra: Row = {}) {
  return { ok: true, ...publicPage(d.cfg), giveaway: d.giveaway, stats: d.stats, me: d.me, ready: !!d.cfg.channel_id, ...extra };
}

function claimed(as: Row | undefined): Who | null {
  const login = String(as?.login ?? "");
  const user_id = String(as?.id ?? "");
  return /^[a-z0-9_]{1,25}$/.test(login) && /^\d{1,20}$/.test(user_id) ? { login, user_id } : null;
}

async function handleInfo(body: Row) {
  if (!body.token) return json(infoReply(await rpc("wg_info", infoArgs(null))));
  const guess = claimed(body.as);
  const [who, early] = await Promise.all([
    whoIs(body.token),
    guess ? rpc("wg_info", infoArgs(guess)) : Promise.resolve(null),
  ]);
  if (!who) {
    const d = early || await rpc("wg_info", infoArgs(null));
    return json(infoReply({ ...d, me: null }, { loggedOut: true }));
  }
  const right = early && guess && guess.user_id === who.user_id && guess.login === who.login;
  return json(infoReply(right ? early : await rpc("wg_info", infoArgs(who))));
}

async function handleBuy(body: Row) {
  const who = await whoIs(body.token);
  if (!who) return fail("Log in with Twitch again.", 401, { reason: "login" });

  const max = body.qty === "max";
  const qty = max ? 1 : Math.floor(Number(body.qty));
  if (!max && (!Number.isFinite(qty) || qty < 1 || qty > 100000)) return fail("Choose how many tickets to buy.");

  const d = await rpc("wg_buy_now", { ...infoArgs(who), p_qty: qty, p_max: max });
  const r = d?.buy as Row;
  const info = infoReply(d.info);
  if (!r?.ok) {
    const extra = { tickets: r?.tickets ?? 0, points: r?.points ?? 0, info };
    if (r?.error === "none") return fail("This giveaway isn't taking entries.", 400, { reason: "closed", info });
    if (r?.error === "closed") return fail("Entries for this giveaway are closed.", 400, { reason: "closed", info });
    if (r?.error === "max") {
      return fail(r.room ? `You can only buy ${r.room} more ticket${r.room === 1 ? "" : "s"}.` : "You already have the most tickets allowed.", 400, { reason: "max", ...extra });
    }
    return fail(`Not enough ${info.page.points_name}. A ticket costs ${d.price} and you have ${r?.points ?? 0}.`, 400, { reason: "points", ...extra });
  }

  if (pageOf(d.info.cfg).chat_entry && d.info.cfg.channel_id) {
    const name = d.info.me?.name || who.login;
    const t = (n: number) => `${n} ticket${n === 1 ? "" : "s"}`;
    const message = r.first ? `@${name} entered the giveaway with ${t(r.bought)}!` : `@${name} bought ${t(r.bought)} more (${r.tickets} total).`;
    later(getConfig().then((cfg) => sendChat(cfg, message)));
  }
  return json({ ok: true, ...r, info });
}

async function handleOverlay(body: Row) {
  const d = await rpc("wg_overlay", { p_key: typeof body.key === "string" ? body.key : null });
  if (!d?.ok) return fail("This overlay link is old. Copy it again from the control page.", 403);
  const p = pageOf(d);
  return json({ ok: true, winner: d.winner, test: d.test, accent: p.accent, points_name: p.points_name, now: new Date().toISOString() });
}

async function handleCron(body: Row) {
  const cfg = await getConfig();
  if (typeof body.key !== "string" || body.key !== cfg.cron_key) return fail("Bad key", 403);
  try {
    await rpc("wg_unschedule", {});
  } catch (err) {
    console.error("Couldn't stop the old points timer. Run setup.sql again.", err);
  }
  return json({ ok: true, skipped: "streamerbot" });
}

async function handleSbSync(body: Row) {
  const rows = (Array.isArray(body.rows) ? body.rows : []).slice(0, 50000).map((r: Row) => ({
    login: text(r?.login, 25).toLowerCase(),
    name: text(r?.name, 25),
    points: Math.max(0, Math.floor(Number(r?.points) || 0)),
  })).filter((r: Row) => /^[a-z0-9_]{1,25}$/.test(r.login));
  const acks = (Array.isArray(body.acks) ? body.acks : []).map(Number).filter((x: number) => Number.isInteger(x) && x > 0).slice(0, 5000);
  const i = (body.info || {}) as Row;
  const info = {
    points_name: text(i.points_name, 30),
    lurk_points: Math.max(0, Math.floor(Number(i.lurk_points) || 0)),
    lurk_minutes: Math.max(1, Math.floor(Number(i.lurk_minutes) || 1)),
    chat_points: Math.max(0, Math.floor(Number(i.chat_points) || 0)),
  };
  const wantsBuy = !!body.buy && typeof body.buy === "object";
  const order = wantsBuy ? sbOrder(body.buy as Row) : null;
  const r = await rpc("wg_sb", {
    p_key: typeof body.key === "string" ? body.key : null,
    p_rows: rows, p_acks: acks, p_info: info, p_buy: order,
  });
  if (!r?.ok) return fail("Wrong Web Giveaway link. Copy it again from the control page into the FFY_Points Builder.", 403);
  const buy = order ? r.buy : wantsBuy ? { ok: false, error: "user" } : null;
  if (buy?.error === "none") buy.error = "closed";
  return json({ ok: true, pending: r.pending || [], acked: r.acked || [], buy });
}

function sbOrder(b: Row): Row | null {
  const login = text(b.login, 25).toLowerCase();
  const user_id = text(b.user_id, 20);
  if (!/^[a-z0-9_]{1,25}$/.test(login) || !/^\d{1,20}$/.test(user_id)) return null;
  const max = b.qty === "max";
  const qty = max ? 1 : Math.floor(Number(b.qty));
  return { login, user_id, max, qty: Number.isFinite(qty) && qty >= 1 && qty <= 100000 ? qty : null };
}

async function handleAdmin(body: Row) {
  const who = await whoIs(body.token);
  if (!who) return fail("Log in with Twitch again.", 401, { reason: "login" });
  if (who.login !== CHANNEL) return fail(`This control page is only for ${CHANNEL}. You're logged in as ${who.login}.`, 403, { reason: "not-owner" });

  const action = body.action;
  if (action === "admin") {
    const d = await rpc("wg_admin", {});
    const missing = SCOPES.filter((x) => !(d.scopes || []).includes(x));
    return json({
      ok: true,
      ...publicPage(d.cfg),
      settings: pageOf(d.cfg),
      connected: d.connected,
      missingScopes: d.connected ? missing : SCOPES,
      overlayKey: d.overlay_key,
      syncLink: `${FN_URL}#${d.sync_key}`,
      lastSync: d.last_sync,
      sbInfo: d.cfg.sb_info || {},
      giveaway: d.giveaway,
      stats: d.stats,
      entries: d.entries,
    });
  }

  const cfg = await getConfig();
  const p = pageOf(cfg);

  if (action === "connect") {
    const state = crypto.randomUUID();
    const back = isUrl(body.back) ? body.back : "";
    await saveConfig({ oauth_state: state, oauth_back: back });
    const url = `https://id.twitch.tv/oauth2/authorize?${new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: FN_URL,
      response_type: "code",
      scope: SCOPES.join(" "),
      state,
      force_verify: "true",
    })}`;
    return json({ ok: true, url });
  }

  if (action === "save-page") {
    const next = cleanPage(body.page || {}, p);
    await saveConfig({ page: next });
    return json({ ok: true, settings: next });
  }

  if (action === "upload") {
    const slots = ["banner", "avatar", "background_image", "points_icon", "prize"];
    const slot = String(body.slot || "");
    if (!slots.includes(slot)) return fail("Unknown image slot");
    const m = /^data:(image\/(png|jpeg|gif|webp));base64,([a-z0-9+/=]+)$/i.exec(String(body.data || ""));
    if (!m) return fail("Use a PNG, JPG, GIF or WebP image.");
    const bytes = Uint8Array.from(atob(m[3]), (c) => c.charCodeAt(0));
    if (bytes.length > 3 * 1024 * 1024) return fail("That image is too big. The limit is 3 MB.");
    const ext = m[2].toLowerCase() === "jpeg" ? "jpg" : m[2].toLowerCase();
    const name = slot === "prize" ? `prize-${Date.now()}.${ext}` : `${slot}.${ext}`;
    const up = await fetch(`${SB_URL}/storage/v1/object/${BUCKET}/${name}`, {
      method: "POST",
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, "Content-Type": m[1], "x-upsert": "true", "Cache-Control": "max-age=31536000" },
      body: bytes,
    });
    if (!up.ok) {
      console.error("Upload failed", up.status, await up.text());
      return fail("Couldn't save the image. Check the web-giveaway storage bucket exists (run setup.sql).", 500);
    }
    const url = `${SB_URL}/storage/v1/object/public/${BUCKET}/${name}?v=${Date.now()}`;
    if (slot !== "prize") await saveConfig({ page: { ...p, [slot]: url } });
    return json({ ok: true, url });
  }

  if (action === "start") {
    const open = await db("wg_giveaways?status=eq.open&select=id");
    if (open?.length) return fail("A giveaway is already running. Draw or cancel it first.");
    const title = text(body.title, 80);
    if (!title) return fail("Give the giveaway a name, like what the prize is.");
    const cost = Math.round(num(body.ticket_cost, 0, 10000000, 0));
    let maxT = Math.round(num(body.max_tickets, 0, 100000, 10));
    if (cost === 0 && maxT === 0) maxT = 1;
    const drawAt = body.draw_at ? new Date(String(body.draw_at)) : null;
    if (drawAt && (isNaN(drawAt.getTime()) || drawAt.getTime() < Date.now() + 60000)) return fail("Pick a draw time in the future.");

    const [g] = await db("wg_giveaways", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        title,
        description: text(body.description, 500) || null,
        prize_image: isUrl(body.prize_image) ? body.prize_image : null,
        ticket_cost: cost,
        max_tickets: maxT,
        draw_at: drawAt ? drawAt.toISOString() : null,
        points_source: p.points_source,
      }),
    });

    if (isUrl(body.site_url) && body.site_url !== p.site_url) await saveConfig({ page: { ...p, site_url: body.site_url } });
    const site = isUrl(body.site_url) ? body.site_url : p.site_url;
    if (p.chat_start) {
      const how = cost > 0 ? `Tickets cost ${cost} ${publicPage(cfg).page.points_name}` : "Entry is free";
      later(sendChat(cfg, `🎁 A giveaway for ${title} has started! ${how}.${site ? ` Enter here: ${site}` : ""}`));
    }
    return json({ ok: true, giveaway: g });
  }

  if (action === "draw") {
    const g = await currentGiveaway();
    if (!g) return fail("There's no giveaway to draw.");
    const r = await rpc("wg_draw", { p_giveaway: g.id });
    if (!r?.ok) return fail(r?.error === "empty" ? (g.status === "drawn" ? "Nobody else is left to draw." : "Nobody has entered yet.") : "Couldn't draw a winner.");
    if (p.chat_winner) {
      const chance = r.total ? formatChance((r.tickets / r.total) * 100) : "";
      later(sendChat(cfg, `🎉 The winner of ${g.title} is @${r.winner}${chance ? ` with a ${chance} chance` : ""}!`));
    }
    return json({ ok: true, ...r });
  }

  if (action === "cancel") {
    const g = await currentGiveaway();
    if (!g || g.status !== "open") return fail("There's no running giveaway to cancel.");
    const r = await rpc("wg_cancel", { p_giveaway: g.id });
    if (!r?.ok) return fail("Couldn't cancel it.");
    if (p.chat_start) later(sendChat(cfg, `The giveaway for ${g.title} was cancelled. Everyone got their ${publicPage(cfg).page.points_name} back.`));
    return json({ ok: true, ...r });
  }

  if (action === "finish") {
    const g = await currentGiveaway();
    if (g && g.status === "drawn") await db(`wg_giveaways?id=eq.${g.id}`, { method: "PATCH", body: JSON.stringify({ status: "cancelled" }) });
    return json({ ok: true });
  }

  if (action === "points") {
    const login = text(body.login, 40).toLowerCase().replace(/^@/, "");
    const amount = Math.round(num(body.amount, -100000000, 100000000, 0));
    if (!/^[a-z0-9_]{2,25}$/.test(login)) return fail("Type a Twitch name.");
    if (!amount) return fail("Type an amount, like 500 or -500.");
    const res = await helixApp(`users?login=${encodeURIComponent(login)}`);
    const user = res.ok ? (await res.json()).data?.[0] : null;
    if (!user) return fail(`Couldn't find ${login} on Twitch.`);
    const pts = await rpc("wg_give_sb", { p_login: user.login, p_name: user.display_name, p_amount: amount });
    return json({ ok: true, name: user.display_name, points: pts });
  }

  if (action === "lookup") {
    const login = text(body.login, 40).toLowerCase().replace(/^@/, "");
    const rows = await db(`wg_sb_points?login=eq.${encodeURIComponent(login)}&select=display_name,login,points`);
    return json({ ok: true, viewer: rows?.[0] || null });
  }

  if (action === "test-overlay") {
    await saveConfig({ overlay_test: new Date().toISOString() });
    return json({ ok: true });
  }

  if (action === "test-chat") {
    const sent = await sendChat(cfg, "✅ FFY Web Giveaway can post in chat.");
    return sent ? json({ ok: true }) : fail("Couldn't post in chat. Click Connect Twitch and allow everything it asks for.");
  }

  if (action === "new-sync-key") {
    const key = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "");
    await saveConfig({ sync_key: key });
    return json({ ok: true, syncLink: FN_URL + "#" + key });
  }

  if (action === "new-overlay-key") {
    const key = crypto.randomUUID().replace(/-/g, "");
    await saveConfig({ overlay_key: key });
    return json({ ok: true, overlayKey: key });
  }

  return fail("Unknown action");
}

function formatChance(p: number) {
  if (p >= 99.95) return "100%";
  if (p >= 10) return `${Math.round(p)}%`;
  if (p >= 1) return `${p.toFixed(1)}%`;
  return `${p.toFixed(2)}%`;
}

async function handleOAuth(url: URL) {
  const cfg = await getConfig();
  const back = cfg.oauth_back || "";
  const go = (params: Record<string, string>) => {
    if (!back) return new Response(params.error ? `Twitch connect failed: ${params.error}` : "Connected. You can close this tab.", { status: 200 });
    const target = new URL(back);
    for (const [k, v] of Object.entries(params)) target.searchParams.set(k, v);
    return new Response(null, { status: 302, headers: { Location: target.toString() } });
  };

  const state = url.searchParams.get("state") || "";
  if (!cfg.oauth_state || state !== cfg.oauth_state) return go({ error: "That login link is old. Click Connect Twitch again." });
  await saveConfig({ oauth_state: null });
  if (url.searchParams.get("error")) return go({ error: url.searchParams.get("error_description") || "Twitch login cancelled" });

  const res = await fetch("https://id.twitch.tv/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      code: url.searchParams.get("code") || "",
      grant_type: "authorization_code",
      redirect_uri: FN_URL,
    }),
  });
  if (!res.ok) {
    console.error("Code exchange failed", res.status, await res.text());
    return go({ error: "Twitch login failed. Check TWITCH_CLIENT_SECRET in Supabase, then try again." });
  }
  const tok = await res.json();
  const v = await fetch("https://id.twitch.tv/oauth2/validate", { headers: { Authorization: `OAuth ${tok.access_token}` } });
  const info = v.ok ? await v.json() : null;
  if (!info?.user_id) return go({ error: "Twitch login failed. Try again." });
  if (String(info.login).toLowerCase() !== CHANNEL) {
    return go({ error: `You logged in as ${info.login}, but this giveaway is set up for ${CHANNEL}. Log out of Twitch and try again.` });
  }

  const u = await fetch(`https://api.twitch.tv/helix/users?id=${info.user_id}`, {
    headers: { "Client-Id": CLIENT_ID, Authorization: `Bearer ${tok.access_token}` },
  });
  const user = u.ok ? (await u.json()).data?.[0] : null;

  await saveConfig({
    channel_id: info.user_id,
    channel_login: info.login,
    channel_name: user?.display_name || info.login,
    channel_image: user?.profile_image_url || null,
    access_token: tok.access_token,
    refresh_token: tok.refresh_token,
    token_expires: new Date(Date.now() + (tok.expires_in || 3600) * 1000).toISOString(),
    scopes: info.scopes || [],
  });

  return go({ connected: "1" });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const url = new URL(req.url);
  const isLogin = req.method === "GET" && (url.searchParams.has("code") || url.searchParams.has("error"));
  if (req.method !== "POST" && !isLogin) return new Response("FFY Web Giveaway is running.", { status: 200, headers: CORS });

  if (!CLIENT_ID || !CLIENT_SECRET || !CHANNEL || !SB_URL || !SB_KEY) {
    console.error("Missing TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET or TWITCH_CHANNEL");
    return fail("The giveaway isn't set up yet. Add TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET and TWITCH_CHANNEL in Supabase > Edge Functions > Secrets.", 500, { reason: "setup" });
  }

  try {
    if (isLogin) return await handleOAuth(url);

    let body: Row;
    try {
      body = await req.json();
    } catch {
      return fail("Bad request");
    }
    switch (body.action) {
      case "info": return await handleInfo(body);
      case "buy": return await handleBuy(body);
      case "overlay": return await handleOverlay(body);
      case "cron": return await handleCron(body);
      case "sb-sync": return await handleSbSync(body);
      default: return await handleAdmin(body);
    }
  } catch (err) {
    console.error(err);
    if (err instanceof OldDatabase) return fail("The database needs the latest update. Run setup.sql again in Supabase > SQL Editor.", 500, { reason: "setup" });
    return fail("Something went wrong on the server. Try again in a moment.", 500);
  }
});
