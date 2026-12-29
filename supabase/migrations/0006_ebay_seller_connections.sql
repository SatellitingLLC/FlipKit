-- Per-user eBay seller OAuth connections (one row per user and environment).
-- Apply after 0005_capture_flows_public_sharing.sql in the Supabase SQL Editor.
-- Idempotent and additive: safe to run again after partial or full application.

-- ---------------------------------------------------------------------------
-- Seller connection rows. Tokens are stored encrypted by the server; rows are
-- never exposed to other users and disconnect leaves a display-only tombstone.
-- ---------------------------------------------------------------------------
create table if not exists public.ebay_connections (
  user_id uuid not null references auth.users (id) on delete cascade,
  environment text not null,
  status text not null default 'needs_setup',
  ebay_user_id text,
  ebay_username text,
  refresh_token_encrypted text,
  refresh_token_expires_at timestamptz,
  scopes text[] not null default '{}'::text[],
  fulfillment_policy_id text,
  free_shipping_fulfillment_policy_id text,
  payment_policy_id text,
  return_policy_id text,
  merchant_location_key text,
  merchant_location_name text,
  connected_at timestamptz,
  disconnected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, environment)
);

-- ---------------------------------------------------------------------------
-- Value, length, and state constraints (drop/add keeps reruns idempotent).
-- ---------------------------------------------------------------------------
alter table public.ebay_connections
  drop constraint if exists ebay_connections_environment_check;

alter table public.ebay_connections
  add constraint ebay_connections_environment_check
  check (environment in ('sandbox', 'production'));

-- Normalize the removed pending-opt-in status from earlier runs of this migration.
update public.ebay_connections
  set status = 'needs_setup'
  where status = 'pending_opt_in';

alter table public.ebay_connections
  drop constraint if exists ebay_connections_status_check;

alter table public.ebay_connections
  add constraint ebay_connections_status_check
  check (
    status in (
      'connected',
      'needs_setup',
      'reconnect_required',
      'disconnected'
    )
  );

alter table public.ebay_connections
  drop constraint if exists ebay_connections_state_check;

alter table public.ebay_connections
  add constraint ebay_connections_state_check
  check (
    (
      status <> 'disconnected'
      and refresh_token_encrypted is not null
      and ebay_user_id is not null
      and connected_at is not null
    )
    or (
      status = 'disconnected'
      and refresh_token_encrypted is null
      and disconnected_at is not null
    )
  );

alter table public.ebay_connections
  drop constraint if exists ebay_connections_ebay_user_id_length_check;

alter table public.ebay_connections
  add constraint ebay_connections_ebay_user_id_length_check
  check (ebay_user_id is null or char_length(ebay_user_id) between 1 and 128);

alter table public.ebay_connections
  drop constraint if exists ebay_connections_ebay_username_length_check;

alter table public.ebay_connections
  add constraint ebay_connections_ebay_username_length_check
  check (ebay_username is null or char_length(ebay_username) between 1 and 64);

alter table public.ebay_connections
  drop constraint if exists ebay_connections_refresh_token_encrypted_length_check;

alter table public.ebay_connections
  add constraint ebay_connections_refresh_token_encrypted_length_check
  check (
    refresh_token_encrypted is null
    or char_length(refresh_token_encrypted) between 1 and 8192
  );

alter table public.ebay_connections
  drop constraint if exists ebay_connections_fulfillment_policy_id_length_check;

alter table public.ebay_connections
  add constraint ebay_connections_fulfillment_policy_id_length_check
  check (
    fulfillment_policy_id is null
    or char_length(fulfillment_policy_id) between 1 and 128
  );

alter table public.ebay_connections
  drop constraint if exists ebay_connections_free_shipping_fulfillment_policy_id_length_check;

alter table public.ebay_connections
  add constraint ebay_connections_free_shipping_fulfillment_policy_id_length_check
  check (
    free_shipping_fulfillment_policy_id is null
    or char_length(free_shipping_fulfillment_policy_id) between 1 and 128
  );

alter table public.ebay_connections
  drop constraint if exists ebay_connections_payment_policy_id_length_check;

alter table public.ebay_connections
  add constraint ebay_connections_payment_policy_id_length_check
  check (
    payment_policy_id is null
    or char_length(payment_policy_id) between 1 and 128
  );

alter table public.ebay_connections
  drop constraint if exists ebay_connections_return_policy_id_length_check;

alter table public.ebay_connections
  add constraint ebay_connections_return_policy_id_length_check
  check (
    return_policy_id is null
    or char_length(return_policy_id) between 1 and 128
  );

alter table public.ebay_connections
  drop constraint if exists ebay_connections_merchant_location_key_length_check;

alter table public.ebay_connections
  add constraint ebay_connections_merchant_location_key_length_check
  check (
    merchant_location_key is null
    or char_length(merchant_location_key) between 1 and 128
  );

alter table public.ebay_connections
  drop constraint if exists ebay_connections_merchant_location_name_length_check;

alter table public.ebay_connections
  add constraint ebay_connections_merchant_location_name_length_check
  check (
    merchant_location_name is null
    or char_length(merchant_location_name) between 1 and 256
  );

-- ---------------------------------------------------------------------------
-- Prevent two active FlipKit users from linking the same eBay seller in one
-- environment. Disconnected tombstones keep ebay_user_id and are excluded.
-- ---------------------------------------------------------------------------
create unique index if not exists ebay_connections_active_seller_idx
  on public.ebay_connections (environment, ebay_user_id)
  where status <> 'disconnected' and ebay_user_id is not null;

-- ---------------------------------------------------------------------------
-- Owner-only RLS; no anon access. Server code uses the authenticated client so
-- every read/write is scoped to auth.uid() in addition to explicit user filters.
-- ---------------------------------------------------------------------------
alter table public.ebay_connections enable row level security;

drop policy if exists "ebay_connections_owner_all" on public.ebay_connections;
create policy "ebay_connections_owner_all" on public.ebay_connections
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

revoke all on table public.ebay_connections from public;
revoke all on table public.ebay_connections from anon;
grant select, insert, update, delete on public.ebay_connections to authenticated;
