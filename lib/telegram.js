// lib/telegram.js – minimal Telegram Bot API client (not an API route)

export function escapeHtml(text = '') {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export async function sendTelegram(html, { buttonText, buttonUrl } = {}) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatIds = (process.env.TELEGRAM_CHAT_ID || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  if (!token || chatIds.length === 0) {
    throw new Error('TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not set');
  }

  const body = {
    text: html,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };
  if (buttonText && buttonUrl) {
    body.reply_markup = { inline_keyboard: [[{ text: buttonText, url: buttonUrl }]] };
  }

  const results = await Promise.all(
    chatIds.map(async chat_id => {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, chat_id }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(`Telegram error for ${chat_id}: ${data.description}`);
      return data;
    })
  );
  return results;
}
