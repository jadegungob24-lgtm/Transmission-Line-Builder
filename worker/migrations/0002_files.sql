-- The projects themselves, in pieces, for a site without an R2 file store.
CREATE TABLE IF NOT EXISTS files (key TEXT NOT NULL, n INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (key, n));
