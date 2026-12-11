-- Seasonal & holiday site themes (decorations shown around the player site). The global mode and switches live in
-- settings under the key 'siteThemes'; the built-in themes are inserted by server/site-themes.mjs.
CREATE TABLE site_themes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,                       -- 'holiday' | 'season' | 'custom'
  builtin INTEGER NOT NULL DEFAULT 0,       -- built-in themes can be edited or disabled, not deleted
  enabled INTEGER NOT NULL DEFAULT 1,
  priority INTEGER NOT NULL DEFAULT 50,     -- 0..100: the highest active one wins when several overlap
  starts_on TEXT NOT NULL,                  -- YYYY-MM-DD activation date
  ends_on TEXT NOT NULL,                    -- YYYY-MM-DD expiration date (inclusive)
  recurring INTEGER NOT NULL DEFAULT 1,     -- 1: the same days every year (the year is ignored)
  accent TEXT NOT NULL,                     -- #rrggbb glow colour
  accent2 TEXT NOT NULL,                    -- #rrggbb decoration colour
  decoration TEXT NOT NULL,                 -- see DECORATIONS in server/site-themes.mjs
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
