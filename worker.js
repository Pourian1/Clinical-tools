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

async function tgCall(token, method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  if (!res.ok) {
    console.error(`${method} failed`, res.status, JSON.stringify(data));
  }
  return { ok: res.ok, status: res.status, data };
}

async function sendMessage(token, payload) {
  return tgCall(token, "sendMessage", payload);
}

async function recordUser(kv, userId) {
  if (!kv || !userId) return;
  const key = `u:${userId}`;
  const existing = await kv.get(key);
  if (existing !== null) return;
  const today = tehranDate();
  await kv.put(key, today, { metadata: { d: today } });
}

async function listUserIds(kv) {
  const ids = [];
  let cursor;
  do {
    const page = await kv.list({ prefix: "u:", cursor });
    for (const k of page.keys) {
      const id = k.name.slice(2);
      if (id && id !== "1") ids.push({ id, d: (k.metadata && k.metadata.d) || "" });
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return ids;
}

async function getStats(kv) {
  const now = new Date();
  const today = tehranDate(now);
  const weekCutoff = tehranDate(new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000));
  const users = await listUserIds(kv);

  let newToday = 0;
  let new7d = 0;
  for (const u of users) {
    if (u.d === today) newToday += 1;
    if (u.d && u.d >= weekCutoff) new7d += 1;
  }
  return { total: users.length, newToday, new7d, today };
}

async function executeBroadcast(token, kv, adminChatId, text) {
  const users = await listUserIds(kv);
  // Keep under Cloudflare Workers free-plan 50 subrequest limit per invocation
  const MAX_PER_RUN = 40;
  const batch = users.slice(0, MAX_PER_RUN);
  const skippedLimit = Math.max(0, users.length - batch.length);

  let sent = 0;
  let blocked = 0;
  let failed = 0;

  for (const u of batch) {
    const r = await sendMessage(token, { chat_id: u.id, text });
    if (r.ok) {
      sent += 1;
    } else if (r.status === 403 || r.status === 400) {
      blocked += 1;
    } else {
      failed += 1;
    }
  }

  let report =
    "📣 گزارش ارسال همگانی\n\n" +
    `✅ ارسال موفق: ${sent}\n` +
    `🚫 بلاک/غیرفعال: ${blocked}\n` +
    `⚠️ خطا: ${failed}`;

  if (skippedLimit > 0) {
    report += `\n\n⏸ ${skippedLimit} کاربر به‌خاطر محدودیت ۴۰تایی پلن رایگان باقی ماند (نیاز به ارسال دسته‌ای).`;
  }

  await sendMessage(token, { chat_id: adminChatId, text: report });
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

    // 1) Handle inline confirmation buttons for /broadcast (admin-only)
    if (update.callback_query) {
      const cb = update.callback_query;
      const fromId = String((cb.from && cb.from.id) || "");
      const cbData = cb.data || "";
      const chatId = cb.message && cb.message.chat && cb.message.chat.id;
      const msgId = cb.message && cb.message.message_id;

      if (!adminId || fromId !== adminId) {
        return new Response("OK");
      }

      if (cbData === "bc_cancel") {
        if (kv) await kv.delete("draft:broadcast");
        await tgCall(token, "answerCallbackQuery", {
          callback_query_id: cb.id,
          text: "لغو شد."
        });
        if (chatId && msgId) {
          await tgCall(token, "editMessageText", {
            chat_id: chatId,
            message_id: msgId,
            text: "❌ ارسال همگانی لغو شد."
          });
        }
        return new Response("OK");
      }

      if (cbData === "bc_send") {
        const draft = kv ? await kv.get("draft:broadcast") : null;
        if (!draft) {
          await tgCall(token, "answerCallbackQuery", {
            callback_query_id: cb.id,
            text: "پیش‌نویس منقضی یا قبلاً ارسال شده.",
            show_alert: true
          });
          return new Response("OK");
        }
        // Delete draft first so double-tap never sends twice
        await kv.delete("draft:broadcast");
        await tgCall(token, "answerCallbackQuery", {
          callback_query_id: cb.id,
          text: "در حال ارسال..."
        });
        if (chatId && msgId) {
          await tgCall(token, "editMessageText", {
            chat_id: chatId,
            message_id: msgId,
            text: "⏳ در حال ارسال پیام همگانی..."
          });
        }
        await executeBroadcast(token, kv, chatId || adminId, draft);
        return new Response("OK");
      }

      return new Response("OK");
    }

    const msg = update.message;
    if (!msg || !msg.chat) return new Response("OK");

    const text = (msg.text || "").trim();
    const senderId = String((msg.from && msg.from.id) || msg.chat.id);

    // 2) /start — welcome + record unique user
    if (/^\/start(@\w+)?(\s|$)/.test(text)) {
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

    // 3) Private /stats command — strictly silent for everyone except ADMIN_ID
    if (/^\/stats(@\w+)?(\s|$)/.test(text)) {
      if (!adminId || senderId !== adminId) return new Response("OK");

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

    // 4) Private /broadcast command — strictly silent for everyone except ADMIN_ID
    if (/^\/broadcast(@\w+)?(\s|$)/s.test(text)) {
      if (!adminId || senderId !== adminId) return new Response("OK");

      if (!kv) {
        await sendMessage(token, {
          chat_id: msg.chat.id,
          text: "KV هنوز وصل نشده (binding به اسم STATS)."
        });
        return new Response("OK");
      }

      const body = text.replace(/^\/broadcast(@\w+)?\s*/s, "").trim();
      if (!body) {
        await sendMessage(token, {
          chat_id: msg.chat.id,
          text: "متن پیام رو بعد از دستور بنویس.\nمثال:\n/broadcast سلام! آپدیت جدید اضافه شد."
        });
        return new Response("OK");
      }

      const users = await listUserIds(kv);
      await kv.put("draft:broadcast", body, { expirationTtl: 600 });

      await sendMessage(token, {
        chat_id: msg.chat.id,
        text:
          `📝 پیش‌نمایش ارسال همگانی (${users.length} کاربر)\n` +
          "────────────────\n" +
          body +
          "\n────────────────\n" +
          "ارسال بشه؟ (۱۰ دقیقه اعتبار دارد)",
        reply_markup: {
          inline_keyboard: [
            [
              { text: "❌ انصراف", callback_data: "bc_cancel" },
              { text: "✅ ارسال به همه", callback_data: "bc_send" }
            ]
          ]
        }
      });
      return new Response("OK");
    }

    return new Response("OK");
  }
};
