const http = require('http');
const TelegramBot = require('node-telegram-bot-api');

// ያልተያዙ ስህተቶች ቦቱን እንዳያጠፉ መከላከያ
process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Rejection:', reason);
});

const token = process.env.BOT_TOKEN;
if (!token) {
  console.error('BOT_TOKEN is missing!');
}

const bot = new TelegramBot(token, {
  polling: {
    interval: 1000,
    params: { timeout: 10 }
  }
});

bot.on('polling_error', (err) => {
  console.error('Polling error:', err.code || err.message);
});

// Render Web Service port እንዲያገኝ HTTP server መክፈት
const PORT = process.env.PORT || 3000;
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Sodo Bingo Bot is running');
});

server.on('error', (err) => {
  console.error('HTTP Server error:', err);
});

server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

// የጨዋታህ ትክክለኛ GitHub Pages ሊንክ
const GAME_URL = 'https://abrahamyasha2-maker.github.io/Sodo-Bingo-/';

// የአስተዳዳሪው የቴሌግራም ሊንክ እና Chat ID (ለወጭ ጥያቄ ብቻ)
const ADMIN_TELEGRAM_URL = 'https://t.me/sodobingosupport';
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID ? Number(process.env.ADMIN_CHAT_ID) : null;

// የክፍያ እና የወጭ አካውንቶች
const ACCOUNTS = {
  telebirr: { number: '0969873938', holder: 'Abraham' },
  cbe: { number: '0969873938', holder: 'Abraham' }
};

// አነስተኛ የማውጣት መጠን
const MIN_WITHDRAW = 100;

// የመጀመሪያ የመመዝገቢያ ቦነስ (ሊወጣ የማይችል)
const INITIAL_BONUS = 50;

// በማስታወሻ የሚቀመጡ መረጃዎች
const usersById = new Map();
const userIdByPhone = new Map();
const userStates = new Map();
const usedReferences = new Set();
const withdrawRequests = new Map();
let nextWithdrawId = 1;

// በቴሌግራም ግራ ታች ያለውን "Menu" ቁልፍ ትዕዛዞች ማስመዝገብ
bot.setMyCommands([
  { command: 'start', description: 'ቦቱን መጀመር / መመዝገብ' },
  { command: 'menu', description: 'ዋና ቁልፎችን ማሳየት' },
  { command: 'play', description: 'ቢንጎ መጫወት' },
  { command: 'deposit', description: 'ገቢ ማድረግ' },
  { command: 'withdraw', description: 'ብር ማውጣት' },
  { command: 'transfer', description: 'ብር ማስተላለፍ' },
  { command: 'balance', description: 'ቀሪ ሂሳብ ማየት' },
  { command: 'help', description: 'መመሪያ እና እገዛ' }
]).catch(() => {});

function normalizePhone(raw) {
  if (!raw) return '';
  let p = String(raw).replace(/[^\d+]/g, '');
  if (p.startsWith('+251')) p = '0' + p.slice(4);
  else if (p.startsWith('251') && p.length === 12) p = '0' + p.slice(3);
  return p;
}

function getTotalBalance(user) {
  return (user.withdrawableBalance || 0) + (user.bonusBalance || 0);
}

// ዋና የታች ምናሌ (2x4 Grid)
function getMainMenuKeyboard() {
  return {
    reply_markup: {
      keyboard: [
        [{ text: '🎮 Play Bingo' }, { text: '💰 ገቢ' }],
        [{ text: '💸 ብር ማውጣት' }, { text: '💸 Transfer' }],
        [{ text: '💰 Check Balance' }, { text: '📄 Instructions' }],
        [{ text: '☎️ Contact Support' }, { text: '✉️ Invite' }]
      ],
      resize_keyboard: true
    }
  };
}

// የክፍያ ዘዴ መምረጫ ቁልፎች (ገቢ ጊዜ)
function getDepositMethodKeyboard() {
  return {
    reply_markup: {
      keyboard: [
        [{ text: '📱 Telebirr' }, { text: '🏦 CBE Birr' }],
        [{ text: '✉️ SMS አልደረሰኝም?' }],
        [{ text: '⬅️ ወደ ዋናው ምናሌ' }]
      ],
      resize_keyboard: true
    }
  };
}

// የወጭ ዘዴ መምረጫ ቁልፎች (ብር ማውጣት ጊዜ)
function getWithdrawMethodKeyboard() {
  return {
    reply_markup: {
      keyboard: [
        [{ text: '📱 Telebirr (ወጭ)' }, { text: '🏦 CBE Birr (ወጭ)' }],
        [{ text: '⬅️ ወደ ዋናው ምናሌ' }]
      ],
      resize_keyboard: true
    }
  };
}

// SMS ማረጋገጫ
function verifyDepositSms(smsText, expectedAmount) {
  const clean = smsText.replace(/,/g, '');
  const lower = clean.toLowerCase();

  const hasPaymentKeyword =
    lower.includes('telebirr') ||
    lower.includes('cbe') ||
    lower.includes('birr') ||
    lower.includes('etb') ||
    lower.includes('transaction') ||
    lower.includes('transferred') ||
    lower.includes('received') ||
    lower.includes('paid') ||
    lower.includes('0969873938') ||
    lower.includes('ገንዘብ') ||
    lower.includes('ብር');

  if (!hasPaymentKeyword) {
    return { valid: false, reason: 'የ Telebirr ወይም CBE Birr የክፍያ SMS አልመሰለም።' };
  }

  const numMatches = clean.match(/\d+(?:\.\d{1,2})?/g) || [];
  const amountsFound = numMatches.map(Number).filter((n) => !isNaN(n) && n > 0);
  const matchedAmount = amountsFound.some((n) => Math.abs(n - expectedAmount) < 0.01);

  if (!matchedAmount) {
    return {
      valid: false,
      reason: `በ SMS ውስጥ የ ${expectedAmount} ብር መጠን አልተገኘም።`
    };
  }

  const refMatch = clean.match(/\b([A-Z]{2,6}\d{4,15}|\d{8,16})\b/i);
  const refKey = refMatch
    ? refMatch[1].toUpperCase()
    : `SMS_${Buffer.from(clean.slice(0, 80)).toString('base64')}`;

  if (usedReferences.has(refKey)) {
    return { valid: false, reason: 'ይህ SMS / Transaction ቀድሞ ጥቅም ላይ ውሏል።' };
  }

  return { valid: true, refKey };
}

// Transaction ID ማረጋገጫ
function verifyTransactionId(rawTxn) {
  const txn = rawTxn.trim().toUpperCase().replace(/\s+/g, '');
  const validFormat = /^[A-Z0-9_-]{6,25}$/.test(txn) && /[A-Z0-9]/.test(txn);

  if (!validFormat) {
    return {
      valid: false,
      reason: 'ትክክለኛ Transaction ID አይደለም (ለምሳሌ፡ TXN987654321 ወይም FT26337XXXXX ያስገቡ)።'
    };
  }

  if (usedReferences.has(txn)) {
    return { valid: false, reason: `Transaction ID (${txn}) ቀድሞ ጥቅም ላይ ውሏል።` };
  }

  return { valid: true, refKey: txn };
}

// /start
bot.onText(/\/start/, (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const firstName = msg.from.first_name || 'ተጫዋች';
  userStates.delete(userId);

  if (usersById.has(userId)) {
    const user = usersById.get(userId);
    bot.sendMessage(
      chatId,
      `እንኳን ደህና መጡ ${firstName}! እንደ አማራጭ ይምረጡ፦\n💰 ጠቅላላ ሂሳብ፡ ${getTotalBalance(user)} ብር\n(ሊወጣ የሚችል፡ ${user.withdrawableBalance} ብር | ቦነስ፡ ${user.bonusBalance} ብር)`,
      getMainMenuKeyboard()
    );
    return;
  }

  bot.sendMessage(
    chatId,
    `ሰላም ${firstName}! ወደ ሶዶ ቢንጎ እንኳን ደህና መጡ።\nለመጀመር እባክዎ መጀመሪያ ይመዝገቡ እና ${INITIAL_BONUS} ብር ቦነስ ያግኙ!`,
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: `📝 Register (${INITIAL_BONUS} ብር ቦነስ)`, callback_data: 'start_register' }]
        ]
      }
    }
  );
});

// /menu - ቁልፎችን ማሳየት
bot.onText(/\/menu/, (msg) => {
  userStates.delete(msg.from.id);
  bot.sendMessage(msg.chat.id, 'እንደ አማራጭ ይምረጡ፦', getMainMenuKeyboard());
});

bot.onText(/\/play/, (msg) => handlePlay(msg.chat.id, msg.from.id));
bot.onText(/\/balance/, (msg) => handleBalance(msg.chat.id, msg.from.id));
bot.onText(/\/deposit/, (msg) => startDepositFlow(msg.chat.id, msg.from.id));
bot.onText(/\/withdraw/, (msg) => startWithdrawFlow(msg.chat.id, msg.from.id));
bot.onText(/\/transfer/, (msg) => startTransferFlow(msg.chat.id, msg.from.id));

bot.onText(/\/help/, (msg) => {
  bot.sendMessage(
    msg.chat.id,
    '📄 የሚገኙ ትዕዛዞች፡-\n/start - መጀመር / መመዝገብ\n/menu - ዋና ቁልፎችን ማሳየት\n/play - ቢንጎ መጫወት\n/deposit - ገቢ ማድረግ\n/withdraw - ብር ማውጣት\n/transfer - ብር ማስተላለፍ\n/balance - ቀሪ ሂሳብ ማየት\n/help - መመሪያ እና እገዛ',
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: '☎️ Contact Support', url: ADMIN_TELEGRAM_URL }]
        ]
      }
    }
  );
});

// የአድሚን ትዕዛዝ፡ ወጭን ማጽደቅ -> /approve_withdraw <requestId>
bot.onText(/\/approve_withdraw\s+(\d+)/, (msg, match) => {
  const reqId = Number(match[1]);
  const req = withdrawRequests.get(reqId);

  if (!req) {
    bot.sendMessage(msg.chat.id, `❌ የወጭ ጥያቄ #${reqId} አልተገኘም።`);
    return;
  }
  if (req.status !== 'pending') {
    bot.sendMessage(msg.chat.id, `ℹ️ የወጭ ጥያቄ #${reqId} ቀድሞ ${req.status} ሆኗል።`);
    return;
  }

  req.status = 'approved';
  const user = usersById.get(req.userId);

  bot.sendMessage(
    msg.chat.id,
    `✅ የወጭ ጥያቄ #${reqId} (${req.amount} ብር በ ${req.method} ወደ ${req.account}) ተረጋግጧል።`
  );

  bot.sendMessage(
    req.userId,
    `✅ ጥያቄዎ ተረጋግጧል!\nየወጣው መጠን፡ ${req.amount} ብር\nዘዴ፡ ${req.method}\nአካውንት፡ ${req.account} (${req.fullName})\nቀሪ ሊወጣ የሚችል ሂሳብ፡ ${user ? user.withdrawableBalance : 0} ብር`
  );
});

// Inline Callback
bot.on('callback_query', (query) => {
  const chatId = query.message.chat.id;
  const userId = query.from.id;
  bot.answerCallbackQuery(query.id);

  if (query.data === 'start_register') {
    if (usersById.has(userId)) {
      bot.sendMessage(chatId, '⚠️ ይህ አካውንት መጀመሪያ ተመዝግቧል! ሁለተኛ መመዝገብ አይቻልም።', getMainMenuKeyboard());
      return;
    }

    bot.sendMessage(
      chatId,
      'ለመመዝገብ እና 50 ብር ቦነስ ለማግኘት ከታች ያለውን «📱 Share Profile & Phone» ቁልፍ ይጫኑ፦',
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

// Contact Registration
bot.on('contact', (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const contact = msg.contact;
  const normPhone = normalizePhone(contact.phone_number);

  if (usersById.has(userId) || (normPhone && userIdByPhone.has(normPhone))) {
    const existingUser = usersById.get(userId) || usersById.get(userIdByPhone.get(normPhone));
    if (!usersById.has(userId) && existingUser) {
      bot.sendMessage(
        chatId,
        '⚠️ ይህ ስልክ ቁጥር መጀመሪያ ተመዝግቧል! አንድ ሰው ሁለት ጊዜ መመዝገብ አይቻልም።'
      );
      return;
    }
    bot.sendMessage(
      chatId,
      `⚠️ ይህ አካውንት መጀመሪያ ተመዝግቧል!\n💰 ቀሪ ሂሳብዎ፡ ${getTotalBalance(existingUser)} ብር`,
      getMainMenuKeyboard()
    );
    return;
  }

  const newUser = {
    userId,
    name: contact.first_name || msg.from.first_name || 'ተጫዋች',
    phone: normPhone,
    withdrawableBalance: 0,
    bonusBalance: INITIAL_BONUS
  };

  usersById.set(userId, newUser);
  if (normPhone) {
    userIdByPhone.set(normPhone, userId);
  }

  bot.sendMessage(
    chatId,
    `✅ በተሳካ ሁኔታ ተመዝግበዋል!\nእንኳን ደስ አሎት! ${INITIAL_BONUS} ብር bonus አግኝተዋል።\n(ማሳሰቢያ፡ የ ${INITIAL_BONUS} ብር ቦነስ ለጨዋታ ሲሆን ማውጣት አይቻልም)\nእንደ አማራጭ ይምረጡ፦`,
    getMainMenuKeyboard()
  );
});

function handlePlay(chatId, userId) {
  const user = usersById.get(userId);
  if (!user) {
    bot.sendMessage(chatId, 'እባክዎ መጀመሪያ /start ብለው ይመዝገቡ እና 50 ብር ቦነስ ያግኙ።');
    return;
  }
  bot.sendMessage(
    chatId,
    `🎮 ቢንጎ ለመጫወት ዝግጁ ነዎት? (ጠቅላላ ሂሳብ፡ ${getTotalBalance(user)} ብር)`,
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: '🎮 Play Bingo', web_app: { url: GAME_URL } }]
        ]
      }
    }
  );
}

function handleBalance(chatId, userId) {
  const user = usersById.get(userId);
  if (!user) {
    bot.sendMessage(chatId, 'እባክዎ መጀመሪያ /start ብለው ይመዝገቡ።');
    return;
  }
  bot.sendMessage(
    chatId,
    `💰 የአሁኑ ሂሳብዎ፡-\n• ጠቅላላ ሂሳብ፡ ${getTotalBalance(user)} ብር\n• ሊወጣ የሚችል ሂሳብ፡ ${user.withdrawableBalance} ብር\n• ቦነስ (ለጨዋታ ብቻ)፡ ${user.bonusBalance} ብር`
  );
}

function startDepositFlow(chatId, userId) {
  const user = usersById.get(userId);
  if (!user) {
    bot.sendMessage(chatId, 'እባክዎ መጀመሪያ /start ብለው ይመዝገቡ።');
    return;
  }
  userStates.set(userId, { step: 'awaiting_deposit_amount' });
  bot.sendMessage(chatId, '💰 ገቢ ለማድረግ ስንት ብር ነው ማስገባት የሚፈልጉት? (ቁጥር ያስገቡ፣ ለምሳሌ፡ 50)');
}

function showPaymentInstructions(chatId, userId, methodKey, methodLabel) {
  const state = userStates.get(userId);
  const amount = state && state.amount ? state.amount : null;

  if (!amount) {
    startDepositFlow(chatId, userId);
    return;
  }

  const acc = ACCOUNTS[methodKey];
  userStates.set(userId, {
    step: 'awaiting_deposit_sms',
    amount,
    method: methodLabel,
    methodKey
  });

  bot.sendMessage(
    chatId,
    `${methodLabel} account ${acc.number} ${acc.holder}\n\nየሚገባው መጠን፡ ${amount} ብር\n\nወደ ላይ ባለው አካውንት ያስተላልፉ እና የደረሶትን *SMS ሙሉ copy አድርገው* ከታች ይለጥፉ።\nSMS ካልደረሶ ከታች ያለውን *«✉️ SMS አልደረሰኝም?»* ይጫኑ።`,
    {
      parse_mode: 'Markdown',
      ...getDepositMethodKeyboard()
    }
  );
}

function startWithdrawFlow(chatId, userId) {
  const user = usersById.get(userId);
  if (!user) {
    bot.sendMessage(chatId, 'እባክዎ መጀመሪያ /start ብለው ይመዝገቡ።');
    return;
  }
  const available = user.withdrawableBalance || 0;
  if (available <= 0) {
    bot.sendMessage(chatId, '❌ በቂ ሂሳብ የለም', getMainMenuKeyboard());
    return;
  }
  userStates.set(userId, { step: 'awaiting_withdraw_method' });
  bot.sendMessage(
    chatId,
    `💸 ብር ማውጣት በየትኛው መንገድ ነው?\n(አነስተኛ ማውጣት፡ ${MIN_WITHDRAW} ብር | ሊወጣ የሚችል ሂሳብዎ፡ ${available} ብር | ቦነስ ማውጣት አይቻልም)`,
    getWithdrawMethodKeyboard()
  );
}

function startTransferFlow(chatId, userId) {
  const user = usersById.get(userId);
  if (!user) {
    bot.sendMessage(chatId, 'እባክዎ መጀመሪያ /start ብለው ይመዝገቡ።');
    return;
  }
  userStates.set(userId, { step: 'awaiting_transfer_phone' });
  bot.sendMessage(chatId, '💸 ገንዘብ ለማስተላለፍ የተቀባዩን ስልክ ቁጥር ያስገቡ፦');
}

bot.on('message', (msg) => {
  if (!msg.text || msg.text.startsWith('/') || msg.contact) return;

  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const text = msg.text.trim();
  const user = usersById.get(userId);
  const state = userStates.get(userId);

  if (text === '⬅️ ወደ ዋናው ምናሌ') {
    userStates.delete(userId);
    bot.sendMessage(chatId, 'እንደ አማራጭ ይምረጡ፦', getMainMenuKeyboard());
    return;
  }

  if (state) {
    if (state.step === 'awaiting_deposit_amount') {
      const amount = Number(text);
      if (isNaN(amount) || amount <= 0) {
        bot.sendMessage(chatId, '⚠️ እባክዎ ትክክለኛ የብር መጠን (ቁጥር) ያስገቡ፣ ለምሳሌ፡ 50');
        return;
      }
      userStates.set(userId, { step: 'awaiting_deposit_method', amount });
      bot.sendMessage(
        chatId,
        `ገቢ የሚያደርጉት መጠን፡ ${amount} ብር\nየክፍያ ዘዴ ይምረጡ፦`,
        getDepositMethodKeyboard()
      );
      return;
    }

    if (state.step === 'awaiting_deposit_method') {
      if (text === '📱 Telebirr') {
        showPaymentInstructions(chatId, userId, 'telebirr', 'Telebirr');
        return;
      }
      if (text === '🏦 CBE Birr') {
        showPaymentInstructions(chatId, userId, 'cbe', 'CBE Birr');
        return;
      }
      if (text === '✉️ SMS አልደረሰኝም?') {
        userStates.set(userId, {
          step: 'awaiting_deposit_txn_id',
          amount: state.amount,
          method: 'Telebirr / CBE Birr'
        });
        bot.sendMessage(
          chatId,
          '🔑 እባክዎ የክፍያውን *Transaction ID* ያስገቡ፦\nለምሳሌ፡ `TXN987654321` ወይም `FT26337XXXXX`',
          { parse_mode: 'Markdown' }
        );
        return;
      }
    }

    if (state.step === 'awaiting_deposit_sms') {
      if (text === '✉️ SMS አልደረሰኝም?') {
        userStates.set(userId, {
          step: 'awaiting_deposit_txn_id',
          amount: state.amount,
          method: state.method
        });
        bot.sendMessage(
          chatId,
          '🔑 እባክዎ የክፍያውን *Transaction ID* ያስገቡ፦\nለምሳሌ፡ `TXN987654321` ወይም `FT26337XXXXX`',
          { parse_mode: 'Markdown' }
        );
        return;
      }
      if (text === '📱 Telebirr') {
        showPaymentInstructions(chatId, userId, 'telebirr', 'Telebirr');
        return;
      }
      if (text === '🏦 CBE Birr') {
        showPaymentInstructions(chatId, userId, 'cbe', 'CBE Birr');
        return;
      }

      const check = verifyDepositSms(text, state.amount);
      if (!check.valid) {
        bot.sendMessage(
          chatId,
          `❌ ገቢዎ አልተረጋገጠም፦ ${check.reason}\nእባክዎ ገንዘብ ማስገባትዎን ያረጋግጡ እና ትክክለኛውን SMS ይላኩ (SMS ከሌለ *«✉️ SMS አልደረሰኝም?»* ይጫኑ)።`,
          { parse_mode: 'Markdown', ...getDepositMethodKeyboard() }
        );
        return;
      }

      usedReferences.add(check.refKey);
      user.withdrawableBalance = (user.withdrawableBalance || 0) + state.amount;
      userStates.delete(userId);

      bot.sendMessage(
        chatId,
        `✅ ገቢዎ ተረጋግቷል!\nየገባው መጠን፡ ${state.amount} ብር\nአሁን ያለዎት ሂሳብ፡ ${getTotalBalance(user)} ብር`,
        getMainMenuKeyboard()
      );
      return;
    }

    if (state.step === 'awaiting_deposit_txn_id') {
      const check = verifyTransactionId(text);
      if (!check.valid) {
        bot.sendMessage(
          chatId,
          `❌ ገቢዎ አልተረጋገጠም፦ ${check.reason}`,
          getDepositMethodKeyboard()
        );
        return;
      }

      usedReferences.add(check.refKey);
      user.withdrawableBalance = (user.withdrawableBalance || 0) + state.amount;
      userStates.delete(userId);

      bot.sendMessage(
        chatId,
        `✅ ገቢዎ ተረጋግቷል! (ID: ${check.refKey})\nየገባው መጠን፡ ${state.amount} ብር\nአሁን ያለዎት ሂሳብ፡ ${getTotalBalance(user)} ብር`,
        getMainMenuKeyboard()
      );
      return;
    }

    if (state.step === 'awaiting_withdraw_method') {
      if (text === '📱 Telebirr (ወጭ)' || text === '📱 Telebirr') {
        userStates.set(userId, { step: 'awaiting_withdraw_account', method: 'Telebirr' });
        bot.sendMessage(
          chatId,
          `📱 ቴሌብር account (${ACCOUNTS.telebirr.number} ${ACCOUNTS.telebirr.holder}) — እባክዎ የ *Telebirr account* (ስልክ ቁጥር) ያስገቡ፦`,
          { parse_mode: 'Markdown' }
        );
        return;
      }
      if (text === '🏦 CBE Birr (ወጭ)' || text === '🏦 CBE Birr') {
        userStates.set(userId, { step: 'awaiting_withdraw_account', method: 'CBE Birr' });
        bot.sendMessage(
          chatId,
          `🏦 CBE Birr account (${ACCOUNTS.cbe.number} ${ACCOUNTS.cbe.holder}) — እባክዎ የ *CBE Birr account* ቁጥር ያስገቡ፦`,
          { parse_mode: 'Markdown' }
        );
        return;
      }
      bot.sendMessage(chatId, '⚠️ እባክዎ ከታች ያሉትን ቁልፎች ተጭነው Telebirr ወይም CBE Birr ይምረጡ።', getWithdrawMethodKeyboard());
      return;
    }

    if (state.step === 'awaiting_withdraw_account') {
      userStates.set(userId, {
        step: 'awaiting_withdraw_fullname',
        method: state.method,
        account: text
      });
      bot.sendMessage(chatId, '👤 እባክዎ *ሙሉ ስም* ያስገቡ፦', { parse_mode: 'Markdown' });
      return;
    }

    if (state.step === 'awaiting_withdraw_fullname') {
      userStates.set(userId, {
        step: 'awaiting_withdraw_amount',
        method: state.method,
        account: state.account,
        fullName: text
      });
      bot.sendMessage(
        chatId,
        `💵 ስንት ብር ነው ማውጣት የሚፈልጉት?\n(ከ ${MIN_WITHDRAW} ብር በታች ማውጣት አይቻልም | ሊወጣ የሚችል ሂሳብዎ፡ ${user.withdrawableBalance} ብር)`
      );
      return;
    }

    if (state.step === 'awaiting_withdraw_amount') {
      const amount = Number(text);
      if (isNaN(amount) || amount <= 0) {
        bot.sendMessage(chatId, '❌ ትክክለኛ የብር መጠን (ቁጥር) ያስገቡ፦');
        return;
      }

      const available = user.withdrawableBalance || 0;
      if (available <= 0 || amount > available) {
        userStates.delete(userId);
        bot.sendMessage(chatId, '❌ በቂ ሂሳብ የለም', getMainMenuKeyboard());
        return;
      }

      if (amount < MIN_WITHDRAW) {
        bot.sendMessage(
          chatId,
          `❌ ከ${MIN_WITHDRAW} ብር ያነስ ማውጣት አይቻልም። ሌላ መጠን ያስገቡ፦`
        );
        return;
      }

      user.withdrawableBalance = available - amount;
      const reqId = nextWithdrawId++;
      withdrawRequests.set(reqId, {
        id: reqId,
        userId,
        method: state.method,
        account: state.account,
        fullName: state.fullName,
        amount,
        status: 'pending'
      });
      userStates.delete(userId);

      if (ADMIN_CHAT_ID) {
        bot.sendMessage(
          ADMIN_CHAT_ID,
          `🏧 አዲስ የወጭ ጥያቄ #${reqId}\n• ተጫዋች፡ ${state.fullName} (${userId})\n• ዘዴ፡ ${state.method}\n• አካውንት፡ ${state.account}\n• መጠን፡ ${amount} ብር\n\nለማጽደቅ፡ /approve_withdraw ${reqId}`
        );
      }

      bot.sendMessage(
        chatId,
        `✅ *ጥያቄዎ ተልኳል!*\n• የጥያቄ ቁጥር፡ #${reqId}\n• ዘዴ፡ ${state.method}\n• አካውንት፡ ${state.account}\n• ስም፡ ${state.fullName}\n• መጠን፡ ${amount} ብር\n• ቀሪ ሊወጣ የሚችል ሂሳብ፡ ${user.withdrawableBalance} ብር\n\nአስተዳዳሪው ሲያረጋግጥ መልዕክት ይደርሶታል።`,
        { parse_mode: 'Markdown', ...getMainMenuKeyboard() }
      );
      return;
    }

    if (state.step === 'awaiting_transfer_phone') {
      const targetPhone = normalizePhone(text);
      const targetUserId = userIdByPhone.get(targetPhone);

      if (!targetUserId || !usersById.has(targetUserId)) {
        userStates.delete(userId);
        bot.sendMessage(
          chatId,
          `❌ *ተቀባዩ — ይህ ቁጥር አልተመዘገበም!*\n(${text}) በሶዶ ቢንጎ አልተመዘገበም።`,
          { parse_mode: 'Markdown', ...getMainMenuKeyboard() }
        );
        return;
      }

      if (targetUserId === userId) {
        userStates.delete(userId);
        bot.sendMessage(chatId, '❌ ለራስዎ አካውንት ማስተላለፍ አይችሉም።', getMainMenuKeyboard());
        return;
      }

      userStates.set(userId, {
        step: 'awaiting_transfer_amount',
        targetUserId,
        targetPhone
      });
      bot.sendMessage(
        chatId,
        `✅ ተቀባዩ ተመዝግቧል (${targetPhone})።\nስንት ብር ማስተላለፍ ይፈልጋሉ? (ሊተላለፍ የሚችል ሂሳብዎ፡ ${user.withdrawableBalance} ብር)`
      );
      return;
    }

    if (state.step === 'awaiting_transfer_amount') {
      const amount = Number(text);
      if (isNaN(amount) || amount <= 0) {
        bot.sendMessage(chatId, '❌ እባክዎ ትክክለኛ የብር መጠን (ቁጥር) ያስገቡ፦');
        return;
      }

      if (amount > (user.withdrawableBalance || 0)) {
        userStates.delete(userId);
        bot.sendMessage(
          chatId,
          '❌ በቂ ሂሳብ የለም',
          getMainMenuKeyboard()
        );
        return;
      }

      const recipient = usersById.get(state.targetUserId);
      user.withdrawableBalance -= amount;
      recipient.withdrawableBalance = (recipient.withdrawableBalance || 0) + amount;
      userStates.delete(userId);

      bot.sendMessage(
        chatId,
        `✅ *${amount} ብር* ወደ ${recipient.name} (${state.targetPhone}) በተሳካ ሁኔታ ተላልፏል።\nቀሪ ሊተላለፍ የሚችል ሂሳብዎ፡ ${user.withdrawableBalance} ብር`,
        { parse_mode: 'Markdown', ...getMainMenuKeyboard() }
      );

      bot.sendMessage(
        recipient.userId,
        `💰 *${amount} ብር* ከ ${user.name} ተቀብለዋል!\nአሁን ያለዎት ሂሳብ፡ ${getTotalBalance(recipient)} ብር`
      );
      return;
    }
  }

  if (!user && text !== '☎️ Contact Support' && text !== '📄 Instructions' && text !== '✉️ Invite') {
    bot.sendMessage(chatId, 'እባክዎ መጀመሪያ /start ብለው ይመዝገቡ።');
    return;
  }

  if (text === '🎮 Play Bingo' || text === '▶️ Play' || text === '🎮 Play') {
    handlePlay(chatId, userId);
  } else if (text === '💰 ገቢ') {
    startDepositFlow(chatId, userId);
  } else if (text === '💸 ብር ማውጣት') {
    startWithdrawFlow(chatId, userId);
  } else if (text === '💸 Transfer') {
    startTransferFlow(chatId, userId);
  } else if (text === '💰 Check Balance' || text === '💰 Balance') {
    handleBalance(chatId, userId);
  } else if (text === '📄 Instructions' || text === '📜 Rules') {
    bot.sendMessage(
      chatId,
      `📄 *የጨዋታ መመሪያ፡-*\n1. በ /start ይመዝገቡ እና ${INITIAL_BONUS} ብር ቦነስ ያግኙ (ቦነስ ለጨዋታ ብቻ ነው)።\n2. በ «🎮 Play Bingo» ጨዋታውን ይጀምሩ።\n3. ገቢ ለማድረግ «💰 ገቢ» ይጠቀሙ፤ ብር ለማውጣት «💸 ብር ማውጣት» ይጠቀሙ (ዝቅተኛ ወጭ ${MIN_WITHDRAW} ብር)።`,
      { parse_mode: 'Markdown' }
    );
  } else if (text === '☎️ Contact Support' || text === '📞 Support') {
    bot.sendMessage(
      chatId,
      '☎️ ለእገዛ እባክዎ አስተዳዳሪውን ያነጋግሩ፦',
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: '☎️ Contact Support', url: ADMIN_TELEGRAM_URL }]
          ]
        }
      }
    );
  } else if (text === '✉️ Invite') {
    bot.sendMessage(
      chatId,
      '✉️ ጓደኞችዎን ወደ ሶዶ ቢንጎ ይጋብዙ! የቦቱን ሊንክ ለጓደኞችዎ ያጋሩ።'
    );
  }
});
const express = require("express");
const app = express();
app.get("/", (req, res) => res.send("Bot is alive"));
const PORT = process.env.PORT || 10000;
app.listen(PORT, () => console.log("Server running on " + PORT));
const express = require("express");
const app = express();
app.get("/", (req, res) => res.send("Bot is alive"));
const PORT = process.env.PORT || 10000;
app.listen(PORT, () => console.log("Server running on " + PORT));
