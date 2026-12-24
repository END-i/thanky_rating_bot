import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isThanks } from '../src/thanks.js';

test('подяка: українською, російською, англійською, з різними закінченнями й регістром', () => {
  for (const text of [
    'дякую', 'Дякую!', 'ДЯКУЮ', 'дякуємо всім', 'Дуже дякую за допомогу', 'дяка', 'дякс', 'спасибі', 'Спс', 'щиро вдячна', 'вдячний',
    'мерсі', 'Merci!', 'danke schön', 'сенкс', 'спасибо большое', 'пасиб', 'благодарю', 'thanks', 'Thank you!', 'thx', 'thankyou', 'tysm', 'ty so much', 'many thanks 🙏',
    'О, працює, дякую', 'дякую, допомогло',
  ]) assert.equal(isThanks(text), true, text);
});

test('не подяка: порожньо, слово всередині іншого, «не дякуй», ввічлива відмова «ні, дякую»', () => {
  for (const text of [
    '', null, undefined, 'привіт', 'дяківка', 'неспасибі', 'Happy Thanksgiving', 'спсх', 'не дякуй', 'Не дякуйте, пусте',
    'не благодарите', 'Ні, дякую', 'ні дякую, вже знайшлося', 'Нет, спасибо', 'No thanks', 'no, thank you', 'ok', 'ty', 'дякувати не треба? не дякуй',
  ]) assert.equal(isThanks(text), false, String(text));
});

test('не подяка: «дякую, але не допомогло» — подякували за спробу', () => {
  for (const text of [
    'дякую, але не допомогло', 'Дякую, на жаль не спрацювало', 'спасибі, але не працює', 'дякую, не вийшло',
    'спасибо, но не помогло', 'спасибо, не работает', 'thanks, but it didn\'t help', 'thanks but it doesn’t work', 'thank you, did not work',
    'дякую, ні допомогло', // помилка в слові, але сенс той самий
  ]) assert.equal(isThanks(text), false, text);
});

test('подяка з «не» деінде в реченні: «не знав, дякую» — це подяка', () => {
  assert.equal(isThanks('не знав цього, дякую'), true);
  assert.equal(isThanks('дякую, тепер не болить'), true);
});
