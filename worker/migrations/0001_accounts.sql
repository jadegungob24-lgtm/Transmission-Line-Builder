-- One row per person who signed in; id is the account number Google gives.
CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL, minute INTEGER NOT NULL DEFAULT 0, writes INTEGER NOT NULL DEFAULT 0);
-- Only a hash of the cookie is kept, so the table alone cannot be used to sign in.
CREATE TABLE sessions (hash TEXT PRIMARY KEY, user TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX sessions_user ON sessions (user);
-- The project itself is a file in R2, named by blob. rev goes up by one with every save.
CREATE TABLE projects (user TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, rev INTEGER NOT NULL, size INTEGER NOT NULL, blob TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (user, id));
