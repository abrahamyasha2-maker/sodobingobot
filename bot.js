const TelegramBot = require('node-telegram-bot-api');

const token = process.env.BOT_TOKEN;
const bot = new TelegramBot(token, { polling: true });

// የጨዋታህን ትክክለኛ GitHub Pages ሊንክ እዚህ አስገባ
const GAME_URL = 'https://abrahamyasha2-maker.github.io/';

// የአስተዳዳሪው የቴሌግራም ሊንክ
const ADMIN_TELEGRAM_URL = 'https://t.me/sodobingosupport';

// የተመዘገቡ ተጫዋቾችን በማስታወሻ ለማስቀመጥ
const registeredUsers = new Map();

// ዋና የታች ቁልፎች (Reply Keyboard)
function getMainKeyboard() {
  return {
    reply_markup: {
      keyboard: [
        [{ text: '🎮 Play' }, { text: '💰 Balance' }],
        [{ text: '📜 Rules' }, { text: '📞 Support' }]
      ],
      resize_keyboard: true
    }
  };
}

// አዲስ ተጫዋች /start ሲል ወይም ሲገባ
bot.onText(/\/start/, (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const firstName = msg.from.first_name || 'ተጫዋች';

  if (registeredUsers.has(userId)) {
    const user = registeredUsers.get(userId);
    bot.sendMessage(
      chatId,
      `እንኳን ደህና መጡ ${firstName}! 🎉\nቀሪ ሂሳብዎ፡ ${user.balance} ብር\nከታች ያሉትን ቁልፎች ይጠቀሙ፦`,
      getMainKeyboard()
    );
    return;
  }

  bot.sendMessage(
    chatId,
    `ሰላም ${firstName}! ወደ ሶዶ ቢንጎ እንኳን ደህና መጡ።\nለመጀመር እባክዎ መጀመሪያ ይመዝገቡ (Register) እና 50 ብር ቦነስ ያግኙ!`,
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: '📝 Register', callback_data: 'start_register' }]
        ]
      }
    }
  );
});

// /balance ትዕዛዝ
bot.onText(/\/balance/, (msg) => {
  const chatId = msg.chat.id;
  const user = registeredUsers.get(msg.from.id);
  const bal = user ? user.balance : 0;
  bot.sendMessage(chatId, `💰 የአሁኑ ሂሳብዎ፡ ${bal} ብር ነው።`);
});

// /deposit ትዕዛዝ
bot.onText(/\/deposit/, (msg) => {
  const chatId = msg.chat.id;
  bot.sendMessage(
    chatId,
    '💳 ገንዘብ ለማስገባት (Deposit) እባክዎ የክፍያ መመሪያውን ይከተሉ ወይም አስተዳዳሪውን ያነጋግሩ፦',
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: '💬 አስተዳዳሪውን ያነጋግሩ', url: ADMIN_TELEGRAM_URL }]
        ]
      }
    }
  );
});

// /withdraw ትዕዛዝ
bot.onText(/\/withdraw/, (msg) => {
  const chatId = msg.chat.id;
  const user = registeredUsers.get(msg.from.id);
  const bal = user ? user.balance : 0;
  bot.sendMessage(
    chatId,
    `🏧 ገንዘብ ለማውጣት (Withdraw) የአሁኑ ቀሪ ሂሳብዎ፡ ${bal} ብር ነው። እባክዎ አስተዳዳሪውን ያነጋግሩ፦`,
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: '💬 አስተዳዳሪውን ያነጋግሩ', url: ADMIN_TELEGRAM_URL }]
        ]
      }
    }
  );
});

// /transfer ትዕዛዝ
bot.onText(/\/transfer/, (msg) => {
  const chatId = msg.chat.id;
  bot.sendMessage(
    chatId,
    '🔄 ገንዘብ ለማስተላለፍ (Transfer) እባክዎ አስተዳዳሪውን ያነጋግሩ፦',
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: '💬 አስተዳዳሪውን ያነጋግሩ', url: ADMIN_TELEGRAM_URL }]
        ]
      }
    }
  );
});

// /help ትዕዛዝ
bot.onText(/\/help/, (msg) => {
  const chatId = msg.chat.id;
  bot.sendMessage(
    chatId,
    'ℹ️ የሚገኙ ትዕዛዞች፡-\n/start - ቦቱን መጀመር / መመዝገብ\n/balance - ሂሳብ ማየት\n/deposit - ገንዘብ ማስገባት\n/withdraw - ገንዘብ ማውጣት\n/transfer - ገንዘብ ማስተላለፍ\n/help - እገዛ',
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: '💬 አስተዳዳሪውን ያነጋግሩ', url: ADMIN_TELEGRAM_URL }]
        ]
      }
    }
  );
});

// Inline ቁልፎች ሲነኩ
bot.on('callback_query', (query) => {
  const chatId = query.message.chat.id;
  const userId = query.from.id;
  const data = query.data;

  bot.answerCallbackQuery(query.id);

  if (data === 'start_register') {
    bot.sendMessage(
      chatId,
      'ለመመዝገብ እባክዎ ከታች ያለውን «📱 Share Profile & Phone» ቁልፍ ይጫኑ፦',
      {
        reply_markup: {
          keyboard: [
            [{ text: '📱 Share Profile & Phone', request_contact: true }]
          ],
          resize_keyboard: true,
          one_time_keyboard: true
        }
      }
    );
  }
});

// ተጫዋቹ Contact / Profile ሲያካፍል
bot.on('contact', (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const contact = msg.contact;

  if (!registeredUsers.has(userId)) {
    registeredUsers.set(userId, {
      name: contact.first_name || msg.from.first_name || 'ተጫዋች',
      phone: contact.phone_number,
      balance: 50
    });
  }

  const user = registeredUsers.get(userId);

  bot.sendMessage(
    chatId,
    `✅ በተሳካ ሁኔታ ተመዝግበዋል!\nእንኳን ደስ አሎት! ${user.balance} ብር bonus አግኝተዋል።`,
    getMainKeyboard()
  );
});

// የታች ቁልፎች ምላሽ
bot.on('message', (msg) => {
  if (!msg.text || msg.text.startsWith('/') || msg.contact) return;

  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const text = msg.text.trim();
  const user = registeredUsers.get(userId);

  if (text === '▶️ Play' || text === '🎮 Play') {
    if (!user) {
      bot.sendMessage(chatId, 'እባክዎ መጀመሪያ /start ብለው ይመዝገቡ።');
      return;
    }

    bot.sendMessage(
      chatId,
      `🎮 ጨዋታውን በቴሌግራም ውስጥ ለመጀመር ከታች ያለውን «Play» ቁልፍ ይጫኑ (ቀሪ ሂሳብ፡ ${user.balance} ብር)፦`,
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: '▶️ Play', web_app: { url: GAME_URL } }]
          ]
        }
      }
    );
  } else if (text === '💰 Balance') {
    const bal = user ? user.balance : 0;
    bot.sendMessage(chatId, `💰 የአሁኑ ሂሳብዎ፡ ${bal} ብር ነው።`);
  } else if (text === '📜 Rules') {
    bot.sendMessage(
      chatId,
      '📜 የጨዋታ ህጎች፡-\n1. ቁጥሮች ሲጠሩ ካርድዎ ላይ ምልክት ያድርጉ።\n2. ቢንጎ ሲሟላ «ቢንጎ» የሚለውን ይጫኑ።'
    );
  } else if (text === '📞 Support') {
    bot.sendMessage(
      chatId,
      '📞 ለእገዛ እባክዎ አስተዳዳሪውን ያነጋግሩ፦',
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: '💬 አስተዳዳሪውን ያነጋግሩ', url: ADMIN_TELEGRAM_URL }]
          ]
        }
      }
    );
  }
});
