// Чи є в тексті подяка: українською, російською чи англійською.

// Межі слова для кирилиці: \b у JavaScript бачить лише латиницю
const START = '(?<!\\p{L})';
const END = '(?!\\p{L})';

/** Основи слів-подяк: «дякую», «дякуємо», «дяка», «спасибі», «спс», «вдячна», «thanks»… */
const WORDS = [
  'дяку\\p{L}*', 'дяк[аиіс]', 'спасиб\\p{L}*', 'пасиб\\p{L}*', 'спс', 'сенкс', 'мерс[іи]', 'merci', 'danke', 'вдячн\\p{L}*',
  'благодар\\p{L}*', 'thank(?:s|u|you)?', 'thx', 'thnx', 'tysm', 'ty\\s+so\\s+much',
];
const THANKS = new RegExp(`${START}(${WORDS.join('|')})${END}`, 'iu');

/** «Не дякуй» — відповідь на подяку; «ні, дякую», «no thanks» — ввічлива відмова. Це не подяки. */
const NOT_THANKS = new RegExp(
  `${START}(не|ні|нет|no)[,!.]?\\s+(дяку\\p{L}*|спасиб\\p{L}*|благодари\\p{L}*|thanks?|thank\\s+you)${END}`,
  'iu',
);

/** «Дякую, але не допомогло» — подякували за спробу, а не за допомогу. */
const DID_NOT_HELP = new RegExp(
  `${START}(не|ні)\\s+(допомогл\\p{L}*|допомага\\p{L}*|помогл\\p{L}*|помога\\p{L}*|працю\\p{L}*|спрацю\\p{L}*|вийшл\\p{L}*|работа\\p{L}*|сработа\\p{L}*|получил\\p{L}*)${END}`
  + `|${START}(didn'?t|doesn'?t|does\\s+not|did\\s+not|not)\\s+(help|work)\\p{L}*${END}`,
  'iu',
);

/** Чи вважати повідомлення подякою. */
export function isThanks(text) {
  if (!text) return false;
  const plain = text.replace(/’|ʼ/g, "'");
  return THANKS.test(plain) && !NOT_THANKS.test(plain) && !DID_NOT_HELP.test(plain);
}
