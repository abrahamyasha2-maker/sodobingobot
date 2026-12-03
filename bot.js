const TelegramBot = require('node-telegram-bot-api');

const token = process.env.BOT_TOKEN;
const bot = new TelegramBot(token, { polling: true });

// የጨዋታህ GitHub Pages ሊንክ
const GAME_URL = 'https://abrahamyasha2-maker.github.io/';

// የአስተዳዳሪው የቴሌግራም ሊንክ እና Chat ID (ለአድሚን ማሳወቂያ)
const ADMIN_TELEGRAM_URL = 'https://t.me/sodobingosupport';
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID ? Number(process.env.ADMIN_CHAT_ID) : null;

// የክፍያ አካውንቶች
const PAYMENT_ACCOUNTS = {
  telebirr: '0969873938',
  cbe: '1000791825796'
};

// የመጀመሪያ የመመዝገቢያ ቦነስ (ሊወጣ የማይችል)
const INITIAL_BONUS = 50;

// በማስታወሻ የሚቀመጡ መረጃዎች
const usersById = new Map();       // userId -> user object
const userIdByPhone = new Map();    // normalizedPhone -> userId
const userStates = new Map();     // userId -> current flow state
const pendingDeposits = new Map();  // userId -> { amount, method, createdAt, verifiedByAdmin }
const approvedTxnIds = new Set();   // በአድሚን የተፈቀዱ Transaction IDs
const withdrawRequests = new Map(); // reqId -> withdraw object
let nextWithdrawId = 1;

// ስልክ ቁጥርን ለማመሳሰል (ለምሳሌ 09... ወይም +2519...)
function normalizePhone(raw) {
  if (!raw) return '';
  let p = String(raw).replace(/[^\d+]/g, '');
  if (p.startsWith('+251')) p = '0' + p.slice(4);
  else if (p.startsWith('251') && p.length === 12) p = '0' + p.slice(3);
  return p;
}

// ጠቅላላ ሂሳብ (ሊወጣ የሚችል + ቦነስ)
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

// /start ትዕዛዝ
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

// /play ትዕዛዝ
bot.onText(/\/play/, (msg) => {
  handlePlay(msg.chat.id, msg.from.id);
});

// /balance ትዕዛዝ
bot.onText(/\/balance/, (msg) => {
  handleBalance(msg.chat.id, msg.from.id);
});

// /deposit ትዕዛዝ
bot.onText(/\/deposit/, (msg) => {
  startDepositFlow(msg.chat.id, msg.from.id);
});

// /withdraw ትዕዛዝ
bot.onText(/\/withdraw/, (msg) => {
  startWithdrawFlow(msg.chat.id, msg.from.id);
});

// /transfer ትዕዛዝ
bot.onText(/\/transfer/, (msg) => {
  startTransferFlow(msg.chat.id, msg.from.id);
});

// /help ትዕዛዝ
bot.onText(/\/help/, (msg) => {
  bot.sendMessage(
    msg.chat.id,
    '📄 የሚገኙ ትዕዛዞች፡-\n/start - መጀመር / መመዝገብ\n/play - ቢንጎ መጫወት\n/balance - ሂሳብ ማየት\n/deposit - ገንዘብ ማስገባት\n/withdraw - ገንዘብ ማውጣት\n/transfer - ገንዘብ ማስተላለፍ\n/help - እገዛ',
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: '☎️ Contact Support', url: ADMIN_TELEGRAM_URL }]
        ]
      }
    }
  );
});

// የአድሚን ትዕዛዝ፡ ገቢን ማጽደቅ -> /approve_deposit <userId> <amount>
bot.onText(/\/approve_deposit\s+(\d+)\s+(\d+(?:\.\d+)?)/, (msg, match) => {
  const targetUserId = Number(match[1]);
  const amount = Number(match[2]);
  const targetUser = usersById.get(targetUserId);

  if (!targetUser) {
    bot.sendMessage(msg.chat.id, `❌ ተጠቃሚ ${targetUserId} አልተገኘም።`);
    return;
  }

  targetUser.withdrawableBalance = (targetUser.withdrawableBalance || 0) + amount;
  pendingDeposits.delete(targetUserId);

  bot.sendMessage(
    msg.chat.id,
    `✅ ለተጠቃሚ ${targetUserId} የ ${amount} ብር ገቢ ተረጋግጧል። አዲስ ሊወጣ የሚችል ሂሳብ፡ ${targetUser.withdrawableBalance} ብር።`
  );

  bot.sendMessage(
    targetUserId,
    `✅ ገቢዎ ተረጋግቷል!\nየገባው መጠን፡ ${amount} ብር\nአሁን ያለዎት ሂሳብ፡ ${getTotalBalance(targetUser)} ብር (ሊወጣ የሚችል፡ ${targetUser.withdrawableBalance} ብር | ቦነስ፡ ${targetUser.bonusBalance} ብር)`
  );
});

// የአድሚን ትዕዛዝ፡ Transaction ID መፍቀድ -> /confirm_txn <TXN_ID> <userId> <amount>
bot.onText(/\/confirm_txn\s+(\S+)\s+(\d+)\s+(\d+(?:\.\d+)?)/, (msg, match) => {
  const txnId = match[1].trim().toUpperCase();
  const targetUserId = Number(match[2]);
  const amount = Number(match[3]);
  const targetUser = usersById.get(targetUserId);

  if (!targetUser) {
    bot.sendMessage(msg.chat.id, `❌ ተጠቃሚ ${targetUserId} አልተገኘም።`);
    return;
  }

  approvedTxnIds.add(txnId);
  targetUser.withdrawableBalance = (targetUser.withdrawableBalance || 0) + amount;
  pendingDeposits.delete(targetUserId);

  bot.sendMessage(msg.chat.id, `✅ Transaction ${txnId} ተፈቅዷል እና ${amount} ብር ተጨምሯል።`);
  bot.sendMessage(
    targetUserId,
    `✅ ገቢዎ ተረጋግቷል! (Transaction ID: ${txnId})\nየተጨመረ መጠን፡ ${amount} ብር\nአሁን ያለዎት ሂሳብ፡ ${getTotalBalance(targetUser)} ብር`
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

// Inline Callback ቁልፎች
bot.on('callback_query', (query) => {
  const chatId = query.message.chat.id;
  const userId = query.from.id;
  const data = query.data;

  bot.answerCallbackQuery(query.id);

  if (data === 'start_register') {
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

// Contact / Profile ሲጋራ (መመዝገብ)
bot.on('contact', (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const contact = msg.contact;
  const normPhone = normalizePhone(contact.phone_number);

  // አንድ ሰው ሁለት ጊዜ እንዳይመዝገብ መፈተሽ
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

// Play Handler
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

// Balance Handler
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

// Deposit Flow Start
function startDepositFlow(chatId, userId) {
  const user = usersById.get(userId);
  if (!user) {
    bot.sendMessage(chatId, 'እባክዎ መጀመሪያ /start ብለው ይመዝገቡ።');
    return;
  }
  userStates.set(userId, { step: 'awaiting_deposit_amount' });
  bot.sendMessage(chatId, '💰 ገቢ ለማድረግ ስንት ብር ነው ማስገባት የሚፈልጉት? (ቁጥር ያስገቡ፣ ለምሳሌ፡ 50)');
}

// Deposit Method Selection
function showPaymentInstructions(chatId, userId, methodKey, methodLabel) {
  const state = userStates.get(userId);
  const amount = state && state.amount ? state.amount : null;

  if (!amount) {
    startDepositFlow(chatId, userId);
    return;
  }

  const accountNumber = PAYMENT_ACCOUNTS[methodKey];
  pendingDeposits.set(userId, {
    amount,
    method: methodLabel,
    createdAt: Date.now()
  });
  userStates.set(userId, {
    step: 'awaiting_deposit_sms',
    amount,
    method: methodLabel,
    methodKey
  });

  bot.sendMessage(
    chatId,
    `💳 የመረጡት የክፍያ ዘዴ፡ ${methodLabel}\nየሚገባው መጠን፡ ${amount} ብር\n\nወደዚህ አካውንት ያስተላልፉ፦\n👉 *${accountNumber}*\n\nገንዘብ ካስተላለፉ በኋላ ከ ${methodLabel} የደረሶትን *SMS ሙሉ copy አድርገው* እዚህ ይለጥፉ።\nSMS ካልደረሶ ከታች ያለውን *«✉️ SMS አልደረሰኝም?»* ይጫኑ።`,
    {
      parse_mode: 'Markdown',
      ...getDepositMethodKeyboard()
    }
  );
}

// Withdraw Flow Start
function startWithdrawFlow(chatId, userId) {
  const user = usersById.get(userId);
  if (!user) {
    bot.sendMessage(chatId, 'እባክዎ መጀመሪያ /start ብለው ይመዝገቡ።');
    return;
  }
  userStates.set(userId, { step: 'awaiting_withdraw_method' });
  bot.sendMessage(
    chatId,
    `💸 ብር ማውጣት በየትኛው መንገድ ነው?\n(ሊወጣ የሚችል ሂሳብዎ፡ ${user.withdrawableBalance} ብር | የ ${user.bonusBalance} ብር ቦነስ ማውጣት አይቻልም)`,
    getWithdrawMethodKeyboard()
  );
}

// Transfer Flow Start
function startTransferFlow(chatId, userId) {
  const user = usersById.get(userId);
  if (!user) {
    bot.sendMessage(chatId, 'እባክዎ መጀመሪያ /start ብለው ይመዝገቡ።');
    return;
  }
  userStates.set(userId, { step: 'awaiting_transfer_phone' });
  bot.sendMessage(chatId, '💸 ገንዘብ ለማስተላለፍ የተቀባዩን ስልክ ቁጥር ያስገቡ፦');
}

// ዋና የመልዕክት እና የቁልፍ አስተናጋጅ
bot.on('message', (msg) => {
  if (!msg.text || msg.text.startsWith('/') || msg.contact) return;

  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const text = msg.text.trim();
  const user = usersById.get(userId);
  const state = userStates.get(userId);

  // ወደ ዋናው ምናሌ መመለሻ
  if (text === '⬅️ ወደ ዋናው ምናሌ') {
    userStates.delete(userId);
    bot.sendMessage(chatId, 'ዋና ምናሌ፦', getMainMenuKeyboard());
    return;
  }

  // ተጠቃሚ በሂደት ላይ ከሆነ
  if (state) {
    // 1. የገቢ መጠን መቀበል
    if (state.step === 'awaiting_deposit_amount') {
      const amount = Number(text);
      if (isNaN(amount) || amount <= 0) {
        bot.sendMessage(chatId, '⚠️ እባክዎ ትክክለኛ የብር መጠን (ቁጥር) ያስገቡ፣ ለምሳሌ፡ 50');
        return;
      }
      userStates.set(userId, { step: 'awaiting_deposit_method', amount });
      bot.sendMessage(
        chatId,
        `ገቢ የሚያደርጉት መጠን፡ ${amount} ብር\nበቴሌብር (Telebirr) ወይም በ CBE Birr ይምረጡ፦`,
        getDepositMethodKeyboard()
      );
      return;
    }

    // 2. የገቢ የክፍያ ዘዴ መምረጥ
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

    // 3. የገቢ SMS ሲለጠፍ (ገንዘብ ሳይገባ እንዳይረጋገጥ ጥብቅ ማረጋገጫ)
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

      // የተላከውን SMS ለአድሚን ማሳወቅ (ገና ሳይረጋገጥ)
      if (ADMIN_CHAT_ID) {
        bot.sendMessage(
          ADMIN_CHAT_ID,
          `📥 አዲስ የገቢ SMS ማረጋገጫ ጥያቄ፡-\n• ተጠቃሚ፡ ${user ? user.name : 'Unknown'} (${userId})\n• ስልክ፡ ${user ? user.phone : '-'}\n• የተጠየቀ መጠን፡ ${state.amount} ብር\n• ዘዴ፡ ${state.method}\n• SMS:\n${text}\n\nለማጽደቅ፡ /approve_deposit ${userId} ${state.amount}`
        );
      }

      // ገንዘብ በአድሚን/ሲስተም ካልተረጋገጠ አያረጋግጥም
      bot.sendMessage(
        chatId,
        '⏳ የላኩት SMS ደርሷል፤ ነገር ግን *ገንዘብ በአካውንት መግባቱ እስካልተረጋገጠ ድረስ ገቢዎ አልተረጋገጠም*።\nገንዘብ ሳያስገቡ ወይም ትክክለኛ ክፍያ ሳይፈጸም አይረጋገጥም። እባክዎ ይጠብቁ ወይም አስተዳዳሪውን ያነጋግሩ፦',
        {
          parse_mode: 'Markdown',
          reply_markup: {
            inline_keyboard: [
              [{ text: '☎️ Contact Support', url: ADMIN_TELEGRAM_URL }]
            ]
          }
        }
      );
      return;
    }

    // 4. Transaction ID ሲገባ (ገንዘብ ሳይገባ እንዳይረጋገጥ ጥብቅ ማረጋገጫ)
    if (state.step === 'awaiting_deposit_txn_id') {
      const txnId = text.toUpperCase();

      if (ADMIN_CHAT_ID) {
        bot.sendMessage(
          ADMIN_CHAT_ID,
          `🔑 አዲስ Transaction ID ማረጋገጫ ጥያቄ፡-\n• ተጠቃሚ፡ ${user ? user.name : 'Unknown'} (${userId})\n• ስልክ፡ ${user ? user.phone : '-'}\n• መጠን፡ ${state.amount} ብር\n• Transaction ID: ${txnId}\n\nለማጽደቅ፡ /confirm_txn ${txnId} ${userId} ${state.amount}`
        );
      }

      if (!approvedTxnIds.has(txnId)) {
        bot.sendMessage(
          chatId,
          `⚠️ Transaction ID (*${txnId}*) በሲስተሙ እስካልተረጋገጠ ድረስ ገቢዎ *አልተረጋገጠም*።\nገንዘብ ሳያስገቡ ካስገቡት አይረጋገጥም። ክፍያውን ከፈጸሙ እባክዎ አስተዳዳሪውን ያነጋግሩ፦`,
          {
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [
                [{ text: '☎️ Contact Support', url: ADMIN_TELEGRAM_URL }]
              ]
            }
          }
        );
        return;
      }

      userStates.delete(userId);
      bot.sendMessage(
        chatId,
        `✅ ገቢዎ ተረጋግቷል!\nአሁን ያለዎት ሂሳብ፡ ${getTotalBalance(user)} ብር`,
        getMainMenuKeyboard()
      );
      return;
    }

    // 5. ወጭ (Withdraw) ዘዴ መምረጥ
    if (state.step === 'awaiting_withdraw_method') {
      if (text === '📱 Telebirr (ወጭ)' || text === '📱 Telebirr') {
        userStates.set(userId, { step: 'awaiting_withdraw_account', method: 'Telebirr' });
        bot.sendMessage(chatId, '📱 እባክዎ የ *Telebirr account* (ስልክ ቁጥር) ያስገቡ፦', { parse_mode: 'Markdown' });
        return;
      }
      if (text === '🏦 CBE Birr (ወጭ)' || text === '🏦 CBE Birr') {
        userStates.set(userId, { step: 'awaiting_withdraw_account', method: 'CBE Birr' });
        bot.sendMessage(chatId, '🏦 እባክዎ የ *CBE Birr account* ቁጥር ያስገቡ፦', { parse_mode: 'Markdown' });
        return;
      }
      bot.sendMessage(chatId, '⚠️ እባክዎ ከታች ያሉትን ቁልፎች ተጭነው Telebirr ወይም CBE Birr ይምረጡ።', getWithdrawMethodKeyboard());
      return;
    }

    // 6. ወጭ አካውንት መቀበል -> ሙሉ ስም መጠየቅ
    if (state.step === 'awaiting_withdraw_account') {
      userStates.set(userId, {
        step: 'awaiting_withdraw_fullname',
        method: state.method,
        account: text
      });
      bot.sendMessage(chatId, '👤 እባክዎ *ሙሉ ስም* ያስገቡ፦', { parse_mode: 'Markdown' });
      return;
    }

    // 7. ወጭ ሙሉ ስም መቀበል -> ስንት ብር እንደሚፈልግ መጠየቅ
    if (state.step === 'awaiting_withdraw_fullname') {
      userStates.set(userId, {
        step: 'awaiting_withdraw_amount',
        method: state.method,
        account: state.account,
        fullName: text
      });
      bot.sendMessage(
        chatId,
        `💵 ስንት ብር ነው ማውጣት የሚፈልጉት?\n(ሊወጣ የሚችል ሂሳብዎ፡ ${user.withdrawableBalance} ብር | ቦነስ ብር ማውጣት አይቻልም)`
      );
      return;
    }

    // 8. ወጭ መጠን መቀበል (ቦነስ ብር እንዳይወጣ እና ሂሳብ መኖሩን ማረጋገጥ)
    if (state.step === 'awaiting_withdraw_amount') {
      const amount = Number(text);
      if (isNaN(amount) || amount <= 0) {
        bot.sendMessage(chatId, '⚠️ እባክዎ ትክክለኛ የብር መጠን (ቁጥር) ያስገቡ፦');
        return;
      }

      const available = user.withdrawableBalance || 0;
      if (amount > available) {
        userStates.delete(userId);
        bot.sendMessage(
          chatId,
          `⚠️ *በቂ ሂሳብ የሎትም!*\nሊወጣ የሚችል ሂሳብዎ፡ ${available} ብር ነው (የ ${user.bonusBalance} ብር ቦነስ ማውጣት አይቻልም)።`,
          { parse_mode: 'Markdown', ...getMainMenuKeyboard() }
        );
        return;
      }

      // ሊወጣ የሚችለውን ሂሳብ መቀነስ እና ጥያቄ መመዝገብ
      user.withdrawableBalance = available - amount;
      const reqId = nextWithdrawId++;
      const reqObj = {
        id: reqId,
        userId,
        method: state.method,
        account: state.account,
        fullName: state.fullName,
        amount,
        status: 'pending'
      };
      withdrawRequests.set(reqId, reqObj);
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

    // 9. Transfer የተቀባይ ስልክ ቁጥር ማረጋገጥ
    if (state.step === 'awaiting_transfer_phone') {
      const targetPhone = normalizePhone(text);
      const targetUserId = userIdByPhone.get(targetPhone);

      if (!targetUserId || !usersById.has(targetUserId)) {
        userStates.delete(userId);
        bot.sendMessage(
          chatId,
          `⚠️ *ተቀባዩ — ይህ ቁጥር አልተመዘገበም!*\n(${text}) በሶዶ ቢንጎ አልተመዘገበም።`,
          { parse_mode: 'Markdown', ...getMainMenuKeyboard() }
        );
        return;
      }

      if (targetUserId === userId) {
        userStates.delete(userId);
        bot.sendMessage(chatId, '⚠️ ለራስዎ አካውንት ማስተላለፍ አይችሉም።', getMainMenuKeyboard());
        return;
      }

      userStates.set(userId, {
        step: 'awaiting_transfer_amount',
        targetUserId,
        targetPhone
      });
      bot.sendMessage(
        chatId,
        `✅ ተቀባዩ ተመዝግቧል (${targetPhone})።\nስንት ብር ማስተላለፍ ይፈልጋሉ? (ሊወጣ/ሊተላለፍ የሚችል ሂሳብዎ፡ ${user.withdrawableBalance} ብር)`
      );
      return;
    }

    // 10. Transfer መጠን መቀበል እና ማስተላለፍ
    if (state.step === 'awaiting_transfer_amount') {
      const amount = Number(text);
      if (isNaN(amount) || amount <= 0) {
        bot.sendMessage(chatId, '⚠️ እባክዎ ትክክለኛ የብር መጠን (ቁጥር) ያስገቡ፦');
        return;
      }

      if (amount > (user.withdrawableBalance || 0)) {
        userStates.delete(userId);
        bot.sendMessage(
          chatId,
          `⚠️ በቂ ሂሳብ የሎትም። ሊተላለፍ የሚችል ሂሳብዎ፡ ${user.withdrawableBalance} ብር ነው።`,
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
        `✅ *${amount} ብር* ወደ ${recipient.name} (${state.targetPhone}) በተሳካ ሁኔታ ተላልፏል።\nቀሪ ሊወጣ የሚችል ሂሳብዎ፡ ${user.withdrawableBalance} ብር`,
        { parse_mode: 'Markdown', ...getMainMenuKeyboard() }
      );

      bot.sendMessage(
        recipient.userId,
        `💰 *${amount} ብር* ከ ${user.name} ተቀብለዋል!\nአሁን ያለዎት ሂሳብ፡ ${getTotalBalance(recipient)} ብር`
      );
      return;
    }
  }

  // ዋና የምናሌ ቁልፎች (በሂደት ላይ ሳይሆን ሲነኩ)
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
      '📄 *የጨዋታ መመሪያ፡-*\n1. በ /start ይመዝገቡ እና 50 ብር ቦነስ ያግኙ (ቦነስ ለጨዋታ ብቻ ነው)።\n2. በ «🎮 Play Bingo» ጨዋታውን ይጀምሩ።\n3. ገቢ ለማድረግ «💰 ገቢ» ይጠቀሙ፤ ብር ለማውጣት «💸 ብር ማውጣት» ይጠቀሙ።',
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
