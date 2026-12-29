export default {
  async fetch(request, env) {
    if (request.method !== "POST") {
      return new Response("OK");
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

      await fetch(
        `https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`,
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
    }

    return new Response("OK");
  }
};
