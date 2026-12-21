-- Normalize legacy demo data before tightened live-only schemas.
-- Apply after 0003_drop_photo_metadata.sql in the Supabase SQL Editor.
-- Idempotent: safe to run again after partial or full application.

-- 1) Map the removed demo_listed status to a valid live status.
update public.items
set status = 'ready'
where status = 'demo_listed';

-- 2) Reset demo-derived top-level columns before clearing demo-tagged JSONB.
-- Old demo analysis seeded weight/dimensions/fragility and shipping from the demo catalog.
update public.items
set weight_oz = null,
    dimensions = null,
    fragile = false,
    shipping = null
where jsonb_typeof(ai_analysis) = 'object'
  and (
    lower(coalesce(ai_analysis ->> 'source', '')) = 'demo'
    or lower(coalesce(ai_analysis ->> 'demo', '')) = 'true'
  );

-- Old demo research/pricing seeded target and listing prices from synthetic comps.
update public.items
set listing_price_cents = null,
    target_price_cents = null
where (
    jsonb_typeof(research) = 'object'
    and (
      lower(coalesce(research ->> 'source', '')) = 'demo'
      or lower(coalesce(research ->> 'demo', '')) = 'true'
    )
  )
  or (
    jsonb_typeof(pricing) = 'object'
    and (
      lower(coalesce(pricing ->> 'source', '')) = 'demo'
      or lower(coalesce(pricing ->> 'researchSource', '')) = 'demo'
      or lower(coalesce(pricing ->> 'demo', '')) = 'true'
    )
  );

-- 3) Clear demo-tagged JSONB documents so inventoryItemSchema can parse rows.
update public.items
set ai_analysis = null
where jsonb_typeof(ai_analysis) = 'object'
  and (
    lower(coalesce(ai_analysis ->> 'source', '')) = 'demo'
    or lower(coalesce(ai_analysis ->> 'demo', '')) = 'true'
  );

update public.items
set research = null
where jsonb_typeof(research) = 'object'
  and (
    lower(coalesce(research ->> 'source', '')) = 'demo'
    or lower(coalesce(research ->> 'demo', '')) = 'true'
  );

update public.items
set listing = null
where jsonb_typeof(listing) = 'object'
  and (
    lower(coalesce(listing ->> 'source', '')) = 'demo'
    or lower(coalesce(listing ->> 'demo', '')) = 'true'
  );

update public.items
set pricing = null
where jsonb_typeof(pricing) = 'object'
  and (
    lower(coalesce(pricing ->> 'source', '')) = 'demo'
    or lower(coalesce(pricing ->> 'researchSource', '')) = 'demo'
    or lower(coalesce(pricing ->> 'demo', '')) = 'true'
  );

update public.items
set publication = null
where jsonb_typeof(publication) = 'object'
  and (
    lower(coalesce(publication ->> 'mode', '')) = 'demo'
    or lower(coalesce(publication ->> 'status', '')) = 'demo_only'
  );

-- 4) Recreate the inventory status check constraint with live-only statuses.
alter table public.items
  drop constraint if exists items_status_check;

alter table public.items
  add constraint items_status_check
  check (status in ('draft', 'analyzing', 'ready', 'listed', 'sold', 'archived'));
