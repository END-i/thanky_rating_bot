-- Подяки: одна від людини одній людині за добу в чаті (день — за Києвом)
CREATE TABLE thanks (
  chat_id INTEGER NOT NULL,
  giver_id INTEGER NOT NULL,
  receiver_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (chat_id, giver_id, receiver_id, day)
);
CREATE INDEX thanks_by_receiver ON thanks (chat_id, receiver_id, created_at);
CREATE INDEX thanks_by_time ON thanks (chat_id, created_at);

-- Ім'я для рейтингу: останнє, яке бачив бот
CREATE TABLE users (
  user_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL
);
