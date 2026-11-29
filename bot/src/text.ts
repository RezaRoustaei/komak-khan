// Everything the bot says, in one place so the wording can be reviewed and changed without touching the logic.

/** Persian digits, with the Persian thousands separator. */
export function fa(n: number): string {
  return n.toLocaleString('fa-IR', { useGrouping: n >= 10000 });
}

/** "۰۸:۳۰" from minutes after midnight. */
export function faTime(minute: number): string {
  const h = Math.floor(minute / 60), m = minute % 60;
  return `${fa(h).padStart(2, '۰')}:${fa(m).padStart(2, '۰')}`;
}

export const T = {
  start: [
    'سلام! این‌جا «کمک‌خوان» است.',
    '',
    'ما روزنامه‌ها و کتاب‌های قدیمی فارسی را دیجیتال می‌کنیم. ماشین‌ها آن‌ها را می‌خوانند، ولی گاهی سرِ یک کلمه شک دارند؛ ما آن سطر را نشانتان می‌دهیم، کلمه را در کادر می‌گذاریم و شما خوانش درست را انتخاب می‌کنید.',
    '',
    'هر پاسخ شما هم متن این کتاب‌ها را برای همه آزاد می‌کند و هم داده‌ای آزاد می‌سازد تا ماشین‌ها فارسی چاپی را بهتر بخوانند. پاسخ‌ها بی‌نام و با پروانهٔ آزاد CC0 منتشر می‌شوند.',
    'از شما فقط شناسهٔ تلگرام و پاسخ‌هایتان را نگه می‌داریم.',
  ].join('\n'),
  chooseProject: 'از کدام کتاب شروع کنیم؟',
  onlyBook: (title: string) => `فعلاً فقط «${title}» آمادهٔ خواندن است. بزن بریم!`,
  bookFinished: (title: string) => `پرسش‌های «${title}» برای شما تمام شد. ممنون! از کتاب دیگری ادامه می‌دهید؟`,
  random: 'فرقی نمی‌کند',
  noProjects: 'هنوز کتابی آمادهٔ خواندن نیست. به‌زودی خبرتان می‌کنیم.',
  projectSet: (title: string) => `«${title}». بزن بریم!`,
  randomSet: 'هر بار از یکی از کتاب‌ها می‌پرسیم. بزن بریم!',

  // A question
  askWord: 'در کادر چه نوشته؟',
  askWords: 'در کادر چه نوشته؟ (بیش از یک کلمه است)',
  askLine: 'این سطر کدام است؟',
  askConfirm: (text: string) => `در کادر نوشته «${text}»؟`,
  askConfirmLine: (text: string) => `این سطر این است؟\n\n${text}`,
  askType: 'ماشین‌ها نتوانستند این را بخوانند. در کادر چه نوشته؟ لطفاً بنویسید؛ اگر متن نیست (نقش، خط، لک)، «متن نیست» را بزنید.',
  yes: 'بله',
  noSomethingElse: '✍️ نه، می‌نویسم',
  noneOfThese: '✍️ هیچ‌کدام، می‌نویسم',
  notText: 'متن نیست',
  notTextAnswered: '✓ متن نیست',
  skip: 'نمی‌دانم، بعدی',
  typeIt: 'لطفاً همان را که در کادر می‌بینید بنویسید، با همان املای قدیمی. (برای رد شدن: /next)',
  typedTooLong: 'کمی طولانی است؛ فقط آنچه در کادر است را بنویسید.',
  answered: (a: string) => `✓ ${a}`,
  skipped: '— رد شد',
  alreadyAnswered: 'این را قبلاً جواب داده‌اید.',
  noMoreTasks: 'فعلاً پرسشی نمانده! ممنون. به‌زودی پرسش‌های تازه می‌رسند.',
  milestone: (n: number) => `${fa(n)} پرسش! دستتان درد نکند. 🌱`,

  // /daily
  dailyAsk: 'هر روز چند پرسش برایتان بفرستیم؟',
  dailyTimeAsk: 'چه ساعتی؟ (به وقت تهران)',
  dailyOff: 'خاموش',
  dailySet: (n: number, minute: number) => `هر روز ساعت ${faTime(minute)} به وقت تهران، ${fa(n)} پرسش. برای تغییر: /daily`,
  dailyStopped: 'پرسش‌های روزانه خاموش شد.',
  dailyHello: (n: number) => `سلام! ${fa(n)} پرسش امروز:`,
  dailyDone: 'پرسش‌های امروز تمام شد. ممنون! اگر باز هم خواستید: /next',

  // /me and /name
  me: (count: number, name: string | null, daily: string | null,
       parts: { label_fa: string; lines: number; lines_done: number }[] = []) => [
    count === 0 ? 'هنوز به پرسشی پاسخ نداده‌اید.' : `تا حالا به ${fa(count)} پرسش پاسخ داده‌اید. ممنون!`,
    name ? `نام شما در فهرست سپاس: ${name}` : 'اگر می‌خواهید نامتان در فهرست سپاس بیاید: /name و بعد نام، مثلاً «/name مریم»',
    daily ?? 'پرسش‌های روزانه: خاموش (/daily)',
    ...(parts.length ? ['', 'شماره‌های باز:', ...parts.map(p => `${p.label_fa}: ${fa(p.lines_done)} از ${fa(p.lines)} سطر`)] : []),
  ].join('\n'),
  nameHelp: 'نامی که در فهرست سپاس بیاید را بعد از /name بنویسید، مثلاً «/name مریم». برای برداشتن: «/name -»',
  nameSet: (name: string) => `ممنون! «${name}» در فهرست سپاس می‌آید.`,
  nameRemoved: 'نامتان از فهرست سپاس برداشته شد.',
  nameTooLong: 'لطفاً نامی کوتاه‌تر (تا ۴۰ حرف).',

  help: [
    '/next پرسش بعدی',
    '/projects انتخاب کتاب',
    '/daily پرسش‌های روزانه',
    '/me کارنامهٔ شما',
    '/name نام در فهرست سپاس',
    '/contact پیام به ما: پیشنهاد کتاب، فرستادن منبع',
  ].join('\n'),
  unknown: 'برای پرسش بعدی /next را بفرستید.',

  contactAsk: [
    'پیامتان را بنویسید و بفرستید: کتاب یا روزنامه‌ای که دوست دارید با هم خوانده شود، اسکن یا منبعی که دارید، یا هر کمک دیگری.',
    'عکس یا فایل هم می‌شود فرستاد.',
    '',
    'پیام فقط برای سازندهٔ کمک‌خوان فرستاده می‌شود و اینجا نگه داشته نمی‌شود. برای انصراف /next را بفرستید.',
  ].join('\n'),
  contactSent: 'رسید، ممنون! پاسخ همین‌جا می‌آید.',
  contactNobody: 'الان کسی برای خواندن پیام‌ها تعریف نشده است. بعداً دوباره امتحان کنید.',
  /** To a maintainer: who wrote. Replying to this message sends the reply back through the bot. */
  contactToUs: (id: number, text?: string) => `✉️ پیام تازه #u${id}\nبرای پاسخ، همین پیام را ریپلای کنید.${text ? '\n\n' + text : ''}`,
  contactReply: (text: string) => `پاسخ کمک‌خوان:\n\n${text}`,
  contactReplied: 'فرستاده شد.',
  /** When D1's free daily allowance is used up: nothing can be saved until it restarts at 00:00 UTC. */
  resting: 'کمک‌خوان امروز به سقف کارش رسیده و این پیام ثبت نشد. ساعت ۳:۳۰ بامداد به وقت تهران دوباره سر کار است؛ ممنون که صبر می‌کنید.',
  oops: 'مشکلی پیش آمد و این پیام انجام نشد. کمی بعد دوباره امتحان کنید.',
  /** To a maintainer, from the usage watcher and /usage. */
  usage: (u: { read: number; written: number; readPct: number; writtenPct: number }) => [
    `خواندن امروز: ${fa(u.read)} ردیف از ۵ میلیون (${fa(u.readPct)}٪)`,
    `نوشتن امروز: ${fa(u.written)} ردیف از ۱۰۰ هزار (${fa(u.writtenPct)}٪)`,
    'از ساعت ۳:۳۰ بامداد تهران (۰۰:۰۰ UTC) از نو.',
  ].join('\n'),
  usageWarning: (u: { read: number; written: number; readPct: number; writtenPct: number }) =>
    `⚠️ مصرف پایگاه داده به ${fa(Math.max(u.readPct, u.writtenPct))}٪ سهم رایگان امروز رسید.\n\n${T.usage(u)}`,
  usageUnknown: 'شمار مصرف در دسترس نیست: CF_API_TOKEN و CF_ACCOUNT_ID را ببینید (DEPLOY.md).',
};

/** The bot's command menu in Telegram. */
export const COMMANDS = [
  { command: 'next', description: 'پرسش بعدی' },
  { command: 'projects', description: 'انتخاب کتاب' },
  { command: 'daily', description: 'پرسش‌های روزانه' },
  { command: 'me', description: 'کارنامهٔ شما' },
  { command: 'name', description: 'نام در فهرست سپاس' },
  { command: 'contact', description: 'پیام به ما' },
  { command: 'help', description: 'راهنما' },
];
