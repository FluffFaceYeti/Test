(function () {
  const SLOTS = {
    banner: { min: 4, max: 12, w: 1920, h: 480, kb: 200, best: "1600 × 300", small: 800 },
    avatar: { min: 1, max: 1, w: 400, h: 400, kb: 100, best: "400 × 400", small: 200 },
    background_image: { min: 4 / 3, max: 2.4, w: 1920, h: 1440, kb: 300, best: "1920 × 1080", small: 960, top: true },
    points_icon: { min: 0, max: Infinity, w: 128, h: 128, kb: 20, best: "64 × 64", small: 32 },
    prize: { min: 1, max: 4, w: 1200, h: 1200, kb: 200, best: "1200 × 600", small: 600 },
  };
  const MAX_IN = 40 * 1024 * 1024;
  const MAX_OUT = 3 * 1024 * 1024;
  const TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

  const size = (n) => (n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");

  function has(bytes, word, end) {
    const c = [...word].map((x) => x.charCodeAt(0));
    const stop = Math.min(bytes.length, end) - c.length;
    for (let i = 0; i <= stop; i++) {
      let j = 0;
      while (j < c.length && bytes[i + j] === c[j]) j++;
      if (j === c.length) return true;
    }
    return false;
  }

  function gifFrames(b) {
    let i = 13 + (b[10] & 0x80 ? 3 * (2 << (b[10] & 7)) : 0);
    let frames = 0;
    const skip = () => { while (i < b.length && b[i]) i += b[i] + 1; i++; };
    while (i < b.length && frames < 2) {
      if (b[i] === 0x21) { i += 2; skip(); }
      else if (b[i] === 0x2c) {
        frames++;
        i += 10 + (b[i + 9] & 0x80 ? 3 * (2 << (b[i + 9] & 7)) : 0) + 1;
        skip();
      } else break;
    }
    return frames;
  }

  function animated(type, b) {
    if (type === "image/gif") return gifFrames(b) > 1;
    if (type === "image/webp") return has(b, "ANIM", 64);
    if (type === "image/png") {
      let i = 8;
      while (i + 8 <= b.length) {
        const len = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
        const name = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
        if (name === "acTL") return true;
        if (name === "IDAT") return false;
        i += len + 12;
      }
    }
    return false;
  }

  function readUrl(blob) {
    return new Promise((ok, bad) => {
      const r = new FileReader();
      r.onload = () => ok(r.result);
      r.onerror = () => bad(new Error("read"));
      r.readAsDataURL(blob);
    });
  }

  function openImage(file) {
    return new Promise((ok, bad) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => ok({ img, done: () => URL.revokeObjectURL(url) });
      img.onerror = () => { URL.revokeObjectURL(url); bad(new Error("open")); };
      img.src = url;
    });
  }

  const toBlob = (canvas, type, q) => new Promise((ok) => canvas.toBlob(ok, type, q));

  function draw(img, crop, w, h) {
    let src = img, sx = crop.x, sy = crop.y, sw = crop.w, sh = crop.h;
    while (sw > w * 2 && sh > h * 2) {
      const step = document.createElement("canvas");
      step.width = Math.round(sw / 2);
      step.height = Math.round(sh / 2);
      const x = step.getContext("2d");
      x.imageSmoothingQuality = "high";
      x.drawImage(src, sx, sy, sw, sh, 0, 0, step.width, step.height);
      src = step; sx = 0; sy = 0; sw = step.width; sh = step.height;
    }
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const x = c.getContext("2d", { willReadFrequently: true });
    x.imageSmoothingQuality = "high";
    x.drawImage(src, sx, sy, sw, sh, 0, 0, w, h);
    return c;
  }

  function seeThrough(c) {
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 255) return true;
    return false;
  }

  async function encode(c, kb) {
    const alpha = seeThrough(c);
    let best = null;
    for (const q of [0.86, 0.78, 0.7, 0.6, 0.5]) {
      let b = await toBlob(c, "image/webp", q);
      if (!b || b.type !== "image/webp") b = await toBlob(c, alpha ? "image/png" : "image/jpeg", q);
      if (b && (!best || b.size < best.size)) best = b;
      if (best && (best.size <= kb * 1024 || best.type === "image/png")) break;
    }
    return best;
  }

  async function prepare(slot, file) {
    const s = SLOTS[slot];
    if (!s) throw new Error("Unknown image slot");
    if (!TYPES.includes(file.type)) throw new Error("Use a PNG, JPG, GIF or WebP image.");
    if (file.size > MAX_IN) throw new Error("That image is too big. The limit is 40 MB.");

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (animated(file.type, bytes)) {
      if (file.size > MAX_OUT) throw new Error(`Animated images can't be shrunk here, and this one is ${size(file.size)}. The limit is 3 MB.`);
      return { data: await readUrl(file), note: `It's animated, so it was kept as it is (${size(file.size)}).` };
    }

    let opened;
    try { opened = await openImage(file); } catch { throw new Error("That image couldn't be opened. Try saving it as a PNG or JPG."); }
    try {
      const { img } = opened;
      const W = img.naturalWidth, H = img.naturalHeight;
      if (!W || !H) throw new Error("That image couldn't be opened. Try saving it as a PNG or JPG.");

      const crop = { x: 0, y: 0, w: W, h: H };
      const ratio = W / H;
      if (ratio < s.min) {
        crop.h = Math.max(1, Math.round(W / s.min));
        crop.y = s.top ? 0 : Math.round((H - crop.h) / 2);
      } else if (ratio > s.max) {
        crop.w = Math.max(1, Math.round(H * s.max));
        crop.x = Math.round((W - crop.w) / 2);
      }
      const cropped = crop.w !== W || crop.h !== H;

      const fit = Math.min(1, s.w / crop.w, s.h / crop.h);
      let w = Math.max(1, Math.round(crop.w * fit)), h = Math.max(1, Math.round(crop.h * fit));
      let blob = await encode(draw(img, crop, w, h), s.kb);
      for (let i = 0; i < 4 && blob && blob.size > s.kb * 1024; i++) {
        w = Math.max(1, Math.round(w * 0.85));
        h = Math.max(1, Math.round(h * 0.85));
        const next = await encode(draw(img, crop, w, h), s.kb);
        if (next && next.size < blob.size) blob = next;
      }
      if (!blob) throw new Error("That image couldn't be shrunk. Try saving it as a JPG first.");

      const keep = !cropped && fit === 1 && file.size <= blob.size;
      const out = keep ? file : blob;
      if (out.size > MAX_OUT) throw new Error("That image is still over 3 MB after shrinking. Try a smaller one.");

      const did = [];
      if (cropped) did.push("cropped");
      if (!keep) did.push(`shrunk from ${size(file.size)} to ${size(out.size)}`);
      let note = did.length ? did.join(" and ") + "." : "";
      note = note.charAt(0).toUpperCase() + note.slice(1);
      const blurry = crop.w < s.small ? `It's only ${W} × ${H}, so it may look blurry. ${s.best} works best.` : "";
      return { data: await readUrl(out), note, blurry };
    } finally {
      opened.done();
    }
  }

  window.WGImages = { prepare, size, SLOTS };
})();
