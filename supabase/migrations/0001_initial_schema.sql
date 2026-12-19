-- FlipKit initial schema for connected mode (Supabase Postgres + Storage)
-- Apply with: supabase db push   (or paste into the Supabase SQL editor)
-- Every table is protected by row-level security keyed to auth.uid().

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Inventory items (core columns + JSONB derived documents)
-- ---------------------------------------------------------------------------
create table if not exists public.items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  sku text not null,
  title text not null check (char_length(title) between 1 and 200),
  category text not null default '',
  brand text not null default '',
  model text not null default '',
  description text not null default '',
  status text not null default 'draft'
    check (status in ('draft', 'analyzing', 'ready', 'demo_listed', 'listed', 'sold', 'archived')),
  condition_grade text not null default 'good'
    check (condition_grade in ('new', 'like_new', 'good', 'fair', 'for_parts')),
  condition_score integer not null default 7 check (condition_score between 1 and 10),
  condition_summary text not null default '',
  condition_notes text not null default '',
  defects jsonb not null default '[]'::jsonb,
  cost_basis_cents integer not null default 0 check (cost_basis_cents >= 0),
  target_price_cents integer check (target_price_cents >= 0),
  listing_price_cents integer check (listing_price_cents >= 0),
  currency text not null default 'USD',
  quantity integer not null default 1 check (quantity > 0),
  tags jsonb not null default '[]'::jsonb,
  location text not null default '',
  acquisition_source text not null default '',
  acquisition_date date,
  weight_oz numeric(10, 2) check (weight_oz is null or weight_oz > 0),
  dimensions jsonb,
  fragile boolean not null default false,
  ai_analysis jsonb,
  research jsonb,
  pricing jsonb,
  shipping jsonb,
  listing jsonb,
  publication jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, sku)
);

create index if not exists items_user_updated_idx on public.items (user_id, updated_at desc);
create index if not exists items_user_status_idx on public.items (user_id, status);

alter table public.items enable row level security;

drop policy if exists "items_owner_all" on public.items;
create policy "items_owner_all" on public.items
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.items to authenticated;

-- ---------------------------------------------------------------------------
-- Photo metadata (binary objects live in the private item-photos bucket)
-- ---------------------------------------------------------------------------
create table if not exists public.photos (
  id uuid primary key,
  item_id uuid not null references public.items (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  parent_id uuid references public.photos (id) on delete cascade,
  role text not null check (role in ('original', 'enhanced')),
  file_name text not null,
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp')),
  width integer not null check (width > 0),
  height integer not null check (height > 0),
  size_bytes bigint not null check (size_bytes >= 0),
  sort_order integer not null default 0,
  storage_path text not null unique,
  created_at timestamptz not null default now()
);

create index if not exists photos_item_idx on public.photos (item_id, sort_order);
create index if not exists photos_user_idx on public.photos (user_id);
create index if not exists photos_parent_idx on public.photos (parent_id);

alter table public.photos enable row level security;

drop policy if exists "photos_owner_all" on public.photos;
create policy "photos_owner_all" on public.photos
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.photos to authenticated;

-- ---------------------------------------------------------------------------
-- Seller profile / settings
-- ---------------------------------------------------------------------------
create table if not exists public.app_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.app_settings enable row level security;

drop policy if exists "app_settings_owner_all" on public.app_settings;
create policy "app_settings_owner_all" on public.app_settings
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.app_settings to authenticated;

-- ---------------------------------------------------------------------------
-- Private storage bucket for item photos
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'item-photos',
  'item-photos',
  false,
  15728640,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

drop policy if exists "item_photos_select_own" on storage.objects;
create policy "item_photos_select_own" on storage.objects
  for select to authenticated
  using (bucket_id = 'item-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "item_photos_insert_own" on storage.objects;
create policy "item_photos_insert_own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'item-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "item_photos_update_own" on storage.objects;
create policy "item_photos_update_own" on storage.objects
  for update to authenticated
  using (bucket_id = 'item-photos' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'item-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "item_photos_delete_own" on storage.objects;
create policy "item_photos_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'item-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
