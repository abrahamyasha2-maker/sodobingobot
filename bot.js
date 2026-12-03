const TelegramBot = require('node-telegram-bot-api');

const TOKEN = process.env.BOT_TOKEN || 'YOUR_BOT_TOKEN_HERE';
const GAME_URL = https://abrahamyasha2-maker.github.io/Sodo-Bingo-/

const bot = new TelegramBot(TOKEN, { polling: true });

bot.onText(/\/start/, (msg) => {
  const chatId = msg.chat.id;
  const user = msg.from || {};
  const firstName = user.first_name || 'ተጫዋች';
  const username = user.username ? user.username : `user_${user.id}`;
  const link = `${GAME_URL}?tg_id=${user.id}&username=${encodeURIComponent(username)}&name=${encodeURIComponent(firstName)}`;

  bot.sendMessage(
    chatId,
    `ሰላም ${firstName}! ወደ *ሶዶ ቢንጎ* እንኳን በደህና መጡ 🎉\nለመጫወት ከታች ያለውን ቁልፍ ይጫኑ 👇`,
    {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [{ text: '🎮 ሶዶ ቢንጎ ክፈት', web_app: { url: link } }],
          [{ text: '🔗 በብሮውዘር ክፈት', url: link }]
        ]
      }
    }
  );
});

bot.on('message', (msg) => {
  if (!msg.text || msg.text.startsWith('/start')) return;
  const chatId = msg.chat.id;
  const text = msg.text.trim().toLowerCase();

  if (text.includes('ሊንክ') || text.includes('link') || text.includes('ጨዋታ')) {
    bot.sendMessage(chatId, `የሶዶ ቢንጎ ሊንክ ይኸውና 👇\n${GAME_URL}`, {
      reply_markup: {
        inline_keyboard: [[{ text: '🎮 ጨዋታ ጀምር', web_app: { url: GAME_URL } }]]
      }
    });
  } else {
    bot.sendMessage(chatId, 'የጨዋታውን ሊንክ ለማግኘት /start ይላኩ ወይም «ሊንክ» ይበሉ።');
  }
});
