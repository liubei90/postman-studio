-- HTTP files become requests inside collections instead of collection kinds.
ALTER TABLE requests ADD COLUMN kind TEXT NOT NULL DEFAULT 'request';
ALTER TABLE requests ADD COLUMN content TEXT NOT NULL DEFAULT '';
