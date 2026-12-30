function tehranDate(date = new Date()) {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Tehran",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

async function sendMessage(token, payload) {
  const res = await fetch(
    `https://api.telegram.org/bot${token}/sendMessage`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }
  );
  if (!res.ok) {
    const errText = await res.text();
    console.error("sendMessage failed", res.status, errText);
  }
}

async function recordUser(kv, userId) {
  if (!kv || !userId) return;
  const key = `u:${userId}`;
  const existing = await kv.get(key);
  if (existing !== null) return;
  const today = tehranDate();
  await kv.put(key, today, { metadata: { d: today } });
}

async function getStats(kv) {
  const now = new Date();
  const today = tehranDate(now);
  const weekCutoff = tehranDate(new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000));

  let total = 0;
  let newToday = 0;
  let new7d = 0;
  let cursor;

  do {
    const page = await kv.list({ prefix: "u:", cursor });
    for (const k of page.keys) {
      total += 1;
      const d = k.metadata && typeof k.metadata.d === "string" ? k.metadata.d : "";
      if (d === today) newToday += 1;
      if (d && d >= weekCutoff) new7d += 1;
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  return { total, newToday, new7d, today };
}

export default {
  async fetch(request, env) {
    const token = (env.BOT_TOKEN || "").trim();
    const adminId = (env.ADMIN_ID || "").trim();
    const kv = env.STATS;

    if (request.method !== "POST") {
      return new Response(
        `OK | token:${token.length > 10 ? "set" : "missing"} | admin:${adminId ? "set" : "missing"} | kv:${kv ? "bound" : "missing"}`
      );
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return new Response("OK");
    }

    const msg = update.message;
    if (!msg || !msg.chat) return new Response("OK");

    const text = (msg.text || "").trim();
    const senderId = String((msg.from && msg.from.id) || msg.chat.id);

    if (text.startsWith("/start")) {
      await recordUser(kv, senderId).catch((err) => console.error("kv put failed", err));

      const welcome =
        "سلام، خوش اومدی! 👋\n\n" +
        "اینجا می‌تونی به ابزارهای تحلیل و تفسیر آزمایش‌های خونی دسترسی داشته باشی.\n\n" +
        "از منوی پایین، وارد مینی اپ شو و ابزار موردنظرت رو انتخاب کن:\n\n" +
        "🫁 ABG / VBG Interpreter\n" +
        "🩸 CBC Interpreter\n\n" +
        "امیدوارم به کارت بیاد! ❤️";

      await sendMessage(token, {
        chat_id: msg.chat.id,
        text: welcome,
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "ورود به Clinical Tools",
                web_app: { url: "https://pourian1.github.io/Clinical-tools/" }
              }
            ]
          ]
        }
      });
      return new Response("OK");
    }

    // Private /stats command — strictly silent for everyone except ADMIN_ID
    if (/^\/stats(@\w+)?(\s|$)/.test(text)) {
      if (!adminId || senderId !== adminId) {
        return new Response("OK");
      }

      if (!kv) {
        await sendMessage(token, {
          chat_id: msg.chat.id,
          text: "KV هنوز وصل نشده (binding به اسم STATS)."
        });
        return new Response("OK");
      }

      try {
        const s = await getStats(kv);
        await sendMessage(token, {
          chat_id: msg.chat.id,
          text:
            "📊 آمار بات Clinical Tools\n\n" +
            `👥 کل کاربران یکتا: ${s.total}\n` +
            `🆕 امروز (${s.today}): ${s.newToday}\n` +
            `📅 ۷ روز اخیر: ${s.new7d}`
        });
      } catch (err) {
        console.error("getStats failed", err);
        await sendMessage(token, {
          chat_id: msg.chat.id,
          text: "خطا در خواندن آمار از KV."
        });
      }
      return new Response("OK");
    }

    return new Response("OK");
  }
};
