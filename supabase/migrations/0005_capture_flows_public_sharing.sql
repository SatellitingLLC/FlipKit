-- Async capture flows and public AI/LLM share views.
-- Apply after 0004_normalize_legacy_live_only.sql in the Supabase SQL Editor.
-- Idempotent: safe to run again after partial or full application.

-- ---------------------------------------------------------------------------
-- Capture flow options, async processing state, and unguessable public token
-- ---------------------------------------------------------------------------
alter table public.items
  add column if not exists capture_flow text not null default 'photo_only',
  add column if not exists condition_preference text not null default 'auto',
  add column if not exists stock_photos_enabled boolean not null default false,
  add column if not exists auto_enhance boolean not null default true,
  add column if not exists capture_hint text not null default '',
  add column if not exists processing_stage text,
  add column if not exists processing_error text,
  add column if not exists processing_warnings jsonb not null default '[]'::jsonb,
  add column if not exists public_token uuid not null default gen_random_uuid();

alter table public.items
  drop constraint if exists items_capture_flow_check;

alter table public.items
  add constraint items_capture_flow_check
  check (capture_flow in ('stock_photos', 'photo_only'));

alter table public.items
  drop constraint if exists items_condition_preference_check;

alter table public.items
  add constraint items_condition_preference_check
  check (condition_preference in ('auto', 'new', 'used'));

alter table public.items
  drop constraint if exists items_processing_warnings_check;

alter table public.items
  add constraint items_processing_warnings_check
  check (jsonb_typeof(processing_warnings) = 'array');

alter table public.items
  drop constraint if exists items_capture_hint_length_check;

alter table public.items
  add constraint items_capture_hint_length_check
  check (char_length(capture_hint) <= 240);

alter table public.items
  drop constraint if exists items_processing_stage_length_check;

alter table public.items
  add constraint items_processing_stage_length_check
  check (processing_stage is null or char_length(processing_stage) <= 40);

alter table public.items
  drop constraint if exists items_processing_error_length_check;

alter table public.items
  add constraint items_processing_error_length_check
  check (processing_error is null or char_length(processing_error) <= 1000);

create unique index if not exists items_public_token_idx on public.items (public_token);

-- ---------------------------------------------------------------------------
-- Photos: allow stock/product photos before the seller's own photos
-- ---------------------------------------------------------------------------
alter table public.photos
  drop constraint if exists photos_role_check;

alter table public.photos
  add constraint photos_role_check
  check (role in ('original', 'enhanced', 'stock'));

-- ---------------------------------------------------------------------------
-- Public share gallery selection (internal helper, not callable by clients)
--
-- Finished public share statuses are exactly: ready, listed, sold.
-- Selection rules:
--   * seller base photos: role = 'original', ordered by sort_order, created_at, id;
--     take up to 10.
--   * stock base photos: role = 'stock', ordered by sort_order, created_at, id;
--     take at most least(8, 10 - seller_count).
--   * final order: selected stock photos first, then selected seller photos.
--   * display photo: latest enhanced child (created_at desc, id desc) of the
--     base photo in the same item, otherwise the base photo itself.
-- ---------------------------------------------------------------------------
create or replace function public.public_share_gallery_photos(p_token uuid)
returns table (
  display_id uuid,
  display_role text,
  display_storage_path text,
  kind text,
  sort_order integer,
  kind_group integer,
  base_id uuid,
  base_created_at timestamptz
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with shared_item as (
    select i.id
    from public.items i
    where i.public_token = p_token
      and i.status in ('ready', 'listed', 'sold')
  ),
  seller_ranked as (
    select
      p.id,
      p.item_id,
      p.role,
      p.sort_order,
      p.created_at,
      p.storage_path,
      row_number() over (
        order by p.sort_order asc, p.created_at asc, p.id asc
      ) as rn
    from public.photos p
    join shared_item si on si.id = p.item_id
    where p.role = 'original'
  ),
  seller_selected as (
    select sr.*
    from seller_ranked sr
    where sr.rn <= 10
  ),
  seller_count as (
    select count(*)::integer as n
    from seller_selected
  ),
  stock_ranked as (
    select
      p.id,
      p.item_id,
      p.role,
      p.sort_order,
      p.created_at,
      p.storage_path,
      row_number() over (
        order by p.sort_order asc, p.created_at asc, p.id asc
      ) as rn
    from public.photos p
    join shared_item si on si.id = p.item_id
    where p.role = 'stock'
  ),
  stock_selected as (
    select sr.*
    from stock_ranked sr
    cross join seller_count sc
    where sr.rn <= least(8, greatest(10 - sc.n, 0))
  ),
  selected_base as (
    select
      sb.id,
      sb.item_id,
      sb.role,
      sb.sort_order,
      sb.created_at,
      sb.storage_path,
      'stock'::text as kind,
      0 as kind_group
    from stock_selected sb
    union all
    select
      sb.id,
      sb.item_id,
      sb.role,
      sb.sort_order,
      sb.created_at,
      sb.storage_path,
      'user'::text as kind,
      1 as kind_group
    from seller_selected sb
  )
  select
    coalesce(enh.id, sb.id) as display_id,
    coalesce(enh.role, sb.role) as display_role,
    coalesce(enh.storage_path, sb.storage_path) as display_storage_path,
    sb.kind,
    sb.sort_order,
    sb.kind_group,
    sb.id as base_id,
    sb.created_at as base_created_at
  from selected_base sb
  left join lateral (
    select e.id, e.role, e.storage_path
    from public.photos e
    where e.role = 'enhanced'
      and e.parent_id = sb.id
      and e.item_id = sb.item_id
    order by e.created_at desc, e.id desc
    limit 1
  ) enh on true
  order by sb.kind_group asc, sb.sort_order asc, sb.created_at asc, sb.id asc;
$$;

revoke all on function public.public_share_gallery_photos(uuid) from public;
revoke all on function public.public_share_gallery_photos(uuid) from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Public share read model (security definer, sanitized fields only)
-- Photos are already gallery-selected and never include storage paths.
-- ---------------------------------------------------------------------------
create or replace function public.get_public_item_share(p_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'item',
    jsonb_build_object(
      'title', i.title,
      'sku', i.sku,
      'brand', i.brand,
      'model', i.model,
      'category', i.category,
      'description', i.description,
      'status', i.status,
      'conditionGrade', i.condition_grade,
      'conditionScore', i.condition_score,
      'conditionSummary', i.condition_summary,
      'defects', i.defects,
      'quantity', i.quantity,
      'tags', i.tags,
      'listing', i.listing,
      'listingPriceCents', i.listing_price_cents,
      'currency', i.currency,
      'createdAt', i.created_at,
      'updatedAt', i.updated_at
    ),
    'photos',
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', g.display_id,
            'role', g.display_role,
            'kind', g.kind,
            'sortOrder', g.sort_order
          )
          order by g.kind_group asc, g.sort_order asc, g.base_created_at asc, g.base_id asc
        )
        from public.public_share_gallery_photos(p_token) g
      ),
      '[]'::jsonb
    )
  )
  from public.items i
  where i.public_token = p_token
    and i.status in ('ready', 'listed', 'sold');
$$;

revoke all on function public.get_public_item_share(uuid) from public;
grant execute on function public.get_public_item_share(uuid) to anon, authenticated;

-- Resolves the storage path for a selected public gallery display photo only.
-- Returns null for unknown tokens, non-finished items, unselected/superseded
-- base photos, and photos beyond the public gallery cap.
create or replace function public.get_public_share_photo_path(
  p_token uuid,
  p_photo_id text
)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select g.display_storage_path
  from public.public_share_gallery_photos(p_token) g
  where g.display_id::text = p_photo_id
  limit 1;
$$;

revoke all on function public.get_public_share_photo_path(uuid, text) from public;
grant execute on function public.get_public_share_photo_path(uuid, text) to anon, authenticated;

-- Storage allowlist: true only for the storage path of a selected gallery
-- display photo belonging to an item in a finished public share status.
create or replace function public.public_share_photo_allowed(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.items i
    cross join lateral public.public_share_gallery_photos(i.public_token) g
    where i.public_token is not null
      and i.status in ('ready', 'listed', 'sold')
      and g.display_storage_path = p_name
  );
$$;

revoke all on function public.public_share_photo_allowed(text) from public;
grant execute on function public.public_share_photo_allowed(text) to anon, authenticated;

drop policy if exists "item_photos_public_share_select" on storage.objects;
create policy "item_photos_public_share_select" on storage.objects
  for select to anon, authenticated
  using (
    bucket_id = 'item-photos'
    and public.public_share_photo_allowed(name)
  );
