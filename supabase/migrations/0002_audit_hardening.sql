-- FlipKit audit hardening migration (apply after 0001_initial_schema.sql)
-- Apply in the Supabase SQL Editor (this project uses the SQL Editor setup path).
-- Re-runnable: safe to run again after partial/full application.

-- ---------------------------------------------------------------------------
-- Private photo bucket: reassert private limits/MIME types even if it exists.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'item-photos',
  'item-photos',
  false,
  15728640,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set name = excluded.name,
    public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------------
-- Ownership helper functions for photo RLS checks (avoid recursive RLS queries)
-- ---------------------------------------------------------------------------
create or replace function public.item_owned_by_current_user(p_item_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.items i
    where i.id = p_item_id
      and i.user_id = (select auth.uid())
  );
$$;

create or replace function public.photo_parent_owned(p_parent_id uuid, p_item_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p_parent_id is null or exists (
    select 1
    from public.photos p
    where p.id = p_parent_id
      and p.user_id = (select auth.uid())
      and p.item_id = p_item_id
  );
$$;

revoke all on function public.item_owned_by_current_user(uuid) from public;
revoke all on function public.photo_parent_owned(uuid, uuid) from public;
grant execute on function public.item_owned_by_current_user(uuid) to authenticated;
grant execute on function public.photo_parent_owned(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Photo RLS: with-check must verify user_id, item ownership, and parent ownership
-- ---------------------------------------------------------------------------
alter table public.photos enable row level security;

drop policy if exists "photos_owner_all" on public.photos;
create policy "photos_owner_all" on public.photos
  for all to authenticated
  using (
    (select auth.uid()) = user_id
    and public.item_owned_by_current_user(item_id)
    and public.photo_parent_owned(parent_id, item_id)
  )
  with check (
    (select auth.uid()) = user_id
    and public.item_owned_by_current_user(item_id)
    and public.photo_parent_owned(parent_id, item_id)
  );

grant select, insert, update, delete on public.photos to authenticated;

-- ---------------------------------------------------------------------------
-- SKU uniqueness is seller-account/deployment scoped (global across items), and
-- SKU format is validated at the database layer. Check for duplicate SKUs first
-- so the migration fails with an actionable message instead of a raw index error.
-- ---------------------------------------------------------------------------
do $$
declare
  duplicate_skus text;
begin
  select string_agg(s.sku, ', ' order by s.sku)
  into duplicate_skus
  from (
    select sku
    from public.items
    group by sku
    having count(*) > 1
    order by sku
    limit 20
  ) s;

  if duplicate_skus is not null then
    raise exception 'Cannot create global unique index on public.items(sku): duplicate SKUs exist (first 20): %. Resolve duplicate SKUs before re-running this migration.', duplicate_skus;
  end if;
end
$$;

do $$
begin
  if exists (
    select 1
    from pg_constraint
    where conname = 'items_user_id_sku_key'
      and conrelid = 'public.items'::regclass
  ) then
    alter table public.items drop constraint items_user_id_sku_key;
  end if;
end
$$;

create unique index if not exists items_sku_global_unique_idx on public.items (sku);

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'items_sku_format_check'
      and conrelid = 'public.items'::regclass
  ) then
    alter table public.items
      add constraint items_sku_format_check
      check (sku ~ '^FK-[A-Z0-9]{6,80}$');
  end if;
end
$$;

-- Reassert DB title bound (matches inventoryItemSchema max 200).
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'items_title_length_check'
      and conrelid = 'public.items'::regclass
  ) then
    alter table public.items
      add constraint items_title_length_check
      check (char_length(title) between 1 and 200);
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Serverless-safe per-user API rate limiting (atomic Postgres RPC).
-- ---------------------------------------------------------------------------
create table if not exists public.api_rate_limits (
  user_id uuid not null references auth.users (id) on delete cascade,
  bucket text not null check (char_length(bucket) between 1 and 80),
  window_start timestamptz not null,
  count integer not null default 0 check (count >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, bucket, window_start)
);

create index if not exists api_rate_limits_user_idx on public.api_rate_limits (user_id);

alter table public.api_rate_limits enable row level security;

-- Only the security-definer RPC below accesses this table; direct client access is denied.
revoke all on table public.api_rate_limits from anon, authenticated;

create or replace function public.consume_api_rate_limit(
  p_bucket text,
  p_limit integer,
  p_window_seconds integer
)
returns table (allowed boolean, retry_after_seconds integer, remaining integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_window_start timestamptz;
  v_count integer;
  v_retry_after integer;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_bucket is null
     or char_length(p_bucket) = 0
     or p_limit is null
     or p_limit <= 0
     or p_window_seconds is null
     or p_window_seconds <= 0 then
    raise exception 'Invalid rate limit parameters' using errcode = '22023';
  end if;

  v_window_start := to_timestamp(
    floor(extract(epoch from v_now) / p_window_seconds) * p_window_seconds
  );

  delete from public.api_rate_limits r
  where r.user_id = v_user_id
    and r.bucket = p_bucket
    and r.window_start < v_window_start - make_interval(secs => p_window_seconds);

  insert into public.api_rate_limits as r (user_id, bucket, window_start, count, updated_at)
  values (v_user_id, p_bucket, v_window_start, 1, v_now)
  on conflict (user_id, bucket, window_start)
  do update set count = r.count + 1, updated_at = v_now
  returning r.count into v_count;

  if v_count <= p_limit then
    return query select true, 0, greatest(p_limit - v_count, 0);
  else
    v_retry_after := greatest(
      1,
      ceil(p_window_seconds - extract(epoch from (v_now - v_window_start)))::integer
    );
    return query select false, v_retry_after, 0;
  end if;
end;
$$;

revoke all on function public.consume_api_rate_limit(text, integer, integer) from public;
grant execute on function public.consume_api_rate_limit(text, integer, integer) to authenticated;
