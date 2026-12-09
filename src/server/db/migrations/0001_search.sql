-- Full-text search over tickets: key, title, description, and comment text.
-- Kept in sync explicitly by the core layer (src/server/core/search.ts), not
-- by triggers, so the logic is visible and testable.
CREATE VIRTUAL TABLE `tickets_fts` USING fts5(
  `ticket_id` UNINDEXED,
  `key`,
  `title`,
  `description`,
  `comments`,
  tokenize = 'porter unicode61 remove_diacritics 2'
);
