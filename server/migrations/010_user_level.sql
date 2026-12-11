-- The chess level a player chose (placement test or manual pick) is kept with the account, so signing in on another
-- device or after clearing the browser never asks for it again.
ALTER TABLE users ADD COLUMN chess_level TEXT;            -- 'beginner' | 'elementary' | 'intermediate' | 'advanced' | 'expert'
ALTER TABLE users ADD COLUMN level_source TEXT;           -- 'placement' | 'manual'
ALTER TABLE users ADD COLUMN level_set_at TEXT;           -- ISO time the level was chosen
ALTER TABLE users ADD COLUMN level_placement TEXT;        -- JSON summary of the last placement test, or NULL
ALTER TABLE users ADD COLUMN onboarded INTEGER NOT NULL DEFAULT 0;

-- Accounts that already exist were created after their owner went through the level step: never ask them again.
UPDATE users SET onboarded = 1;
