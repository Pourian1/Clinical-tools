export default {
  async fetch(request, env) {
    const token = (env.BOT_TOKEN || "").trim();

    if (request.method !== "POST") {
      return new Response(`OK | token:${token.length > 10 ? "set" : "missing"}`);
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
    if (text.startsWith("/start")) {
      const welcome =
        "سلام، خوش اومدی! 👋\n\n" +
        "اینجا می‌تونی به ابزارهای تحلیل و تفسیر آزمایش‌های خونی دسترسی داشته باشی.\n\n" +
        "از منوی پایین، وارد مینی اپ شو و ابزار موردنظرت رو انتخاب کن:\n\n" +
        "🫁 ABG / VBG Interpreter\n" +
        "🩸 CBC Interpreter\n\n" +
        "امیدوارم به کارت بیاد! ❤️";

      const res = await fetch(
        `https://api.telegram.org/bot${token}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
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
          })
        }
      );

      if (!res.ok) {
        const errText = await res.text();
        console.error("sendMessage failed", res.status, errText);
      }
    }

    return new Response("OK");
  }
};
