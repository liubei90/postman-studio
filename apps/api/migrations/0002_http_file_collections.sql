-- Add HTTP-file collections: collections are either folder trees ('folder') or editable HTTP files ('http').
ALTER TABLE collections ADD COLUMN kind TEXT NOT NULL DEFAULT 'folder';
ALTER TABLE collections ADD COLUMN content TEXT NOT NULL DEFAULT '';
