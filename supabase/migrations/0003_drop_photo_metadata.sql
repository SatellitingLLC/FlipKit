-- Drop derived photo metadata columns that are no longer stored.
-- The actual objects in Storage (and Sharp on the server) remain the source of
-- truth for type and dimensions; the photos table only keeps relational metadata.
-- Safe to run after 0001 and 0002; idempotent.

alter table public.photos
  drop column if exists mime_type,
  drop column if exists width,
  drop column if exists height,
  drop column if exists size_bytes;
