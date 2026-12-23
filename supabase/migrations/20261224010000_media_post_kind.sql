-- Add 'post' to media.kind so a Posts image carries its own purpose instead of
-- borrowing 'attachment'. ADDITIVE ONLY: the four existing kinds are preserved
-- verbatim, nothing is dropped but the constraint being replaced, and no other
-- table, policy or grant is touched.
--
-- Idempotent: drop-if-exists then add. Re-applying is a no-op in effect.
alter table public.media drop constraint if exists media_kind_check;
alter table public.media add constraint media_kind_check
  check (kind in ('avatar','cover','background','attachment','post'));
