-- Trainer Wallet phase 1
--
-- Design: coaches earn PokéCoins from verified league results and spend them on Poké Balls
-- that catch cosmetic Pokémon into a personal Trainer Pokédex. Nothing purchased may affect
-- draft points, rosters, timers, or match rules — collection/flair only.
--
-- The app DB is the source of truth. All balances derive from the append-only wallet_ledger.
-- Match/season payouts are posted app-side via the service role (wallet_post_entries) and are
-- idempotent by idempotency_key. Ball opens run as the signed-in coach via wallet_open_ball.
--
-- Safe to auto-apply: create-if-not-exists / create-or-replace; wallet_species seed runs only
-- when public.pokepedia_pokemon exists (skipped CI Postgres).

-- ---------------------------------------------------------------------------
-- 1. wallet_ledger (append-only coin ledger)
-- ---------------------------------------------------------------------------
create table if not exists public.wallet_ledger (
  id bigint generated always as identity primary key,
  coach_id uuid not null references public.coaches (id),
  season_id uuid references public.seasons (id),
  amount integer not null check (amount <> 0),
  reason text not null check (reason in (
    'match_played',
    'match_win',
    'match_sweep',
    'match_upset',
    'match_kos',
    'result_on_time',
    'win_streak',
    'pickem_correct',
    'daily_checkin',
    'playoff_berth',
    'playoff_finals',
    'playoff_champion',
    'ball_purchase',
    'wager_stake',
    'wager_payout',
    'admin_adjustment',
    'match_reversal'
  )),
  source_type text not null,
  source_id text,
  idempotency_key text not null unique,
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid,
  created_at timestamptz not null default now()
);

create index if not exists wallet_ledger_coach_created_at_idx
  on public.wallet_ledger (coach_id, created_at desc);

comment on table public.wallet_ledger is
  'Append-only PokéCoin ledger. Balances = sum(amount). Client roles may only SELECT own rows.';

alter table public.wallet_ledger enable row level security;

revoke all on table public.wallet_ledger from public, anon, authenticated;
grant select on table public.wallet_ledger to authenticated;
grant all on table public.wallet_ledger to service_role;
-- Identity PK sequence (name can vary); needed for service_role inserts.
do $$
declare
  seq regclass;
begin
  seq := pg_get_serial_sequence('public.wallet_ledger', 'id')::regclass;
  if seq is not null then
    execute format('grant usage, select on sequence %s to service_role', seq);
  end if;
end;
$$;

drop policy if exists wallet_ledger_select_own on public.wallet_ledger;
create policy wallet_ledger_select_own
  on public.wallet_ledger
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.coaches c
      where c.id = wallet_ledger.coach_id
        and c.user_id = auth.uid()
    )
  );

-- Block UPDATE / DELETE at the trigger layer (append-only).
create or replace function public.wallet_ledger_block_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'wallet_ledger is append-only';
end;
$$;

drop trigger if exists wallet_ledger_block_mutation on public.wallet_ledger;
create trigger wallet_ledger_block_mutation
  before update or delete on public.wallet_ledger
  for each row
  execute function public.wallet_ledger_block_mutation();

revoke update, delete, truncate on table public.wallet_ledger from anon, authenticated;
revoke insert on table public.wallet_ledger from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. wallet_inventory (award-only items; Master Ball)
-- ---------------------------------------------------------------------------
create table if not exists public.wallet_inventory (
  coach_id uuid not null references public.coaches (id),
  item text not null check (item in ('master_ball')),
  quantity integer not null default 0 check (quantity >= 0),
  updated_at timestamptz not null default now(),
  primary key (coach_id, item)
);

comment on table public.wallet_inventory is
  'Award-only wallet items (e.g. Master Ball). No client writes; mutated by security definer RPCs.';

alter table public.wallet_inventory enable row level security;

revoke all on table public.wallet_inventory from public, anon, authenticated;
grant select on table public.wallet_inventory to authenticated;
grant all on table public.wallet_inventory to service_role;

drop policy if exists wallet_inventory_select_own on public.wallet_inventory;
create policy wallet_inventory_select_own
  on public.wallet_inventory
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.coaches c
      where c.id = wallet_inventory.coach_id
        and c.user_id = auth.uid()
    )
  );

-- ---------------------------------------------------------------------------
-- 3. wallet_species (catch pool, National Dex 1..1025)
-- ---------------------------------------------------------------------------
create table if not exists public.wallet_species (
  species_id integer primary key,
  name text not null,
  bst integer not null,
  generation integer,
  is_legendary boolean not null default false,
  is_mythical boolean not null default false,
  rarity text not null check (rarity in ('common', 'uncommon', 'rare', 'epic', 'legendary'))
);

comment on table public.wallet_species is
  'Trainer Wallet catch pool (one row per National Dex species 1..1025). Read-only for clients.';

alter table public.wallet_species enable row level security;

revoke all on table public.wallet_species from public, anon, authenticated;
grant select on table public.wallet_species to anon, authenticated;
grant all on table public.wallet_species to service_role;

drop policy if exists wallet_species_select_anon on public.wallet_species;
create policy wallet_species_select_anon
  on public.wallet_species
  for select
  to anon
  using (true);

drop policy if exists wallet_species_select_authenticated on public.wallet_species;
create policy wallet_species_select_authenticated
  on public.wallet_species
  for select
  to authenticated
  using (true);

-- Seed from pokepedia when present (skipped on bare CI Postgres).
do $$
declare
  legendary_ids integer[] := array[
    144,145,146,150,151,243,244,245,249,250,251,377,378,379,380,381,382,383,384,385,386,
    480,481,482,483,484,485,486,487,488,489,490,491,492,493,494,638,639,640,641,642,643,
    644,645,646,647,648,649,716,717,718,719,720,721,772,773,785,786,787,788,789,790,791,
    792,800,801,802,807,808,809,888,889,890,891,892,893,894,895,896,897,898,905,1001,
    1002,1003,1004,1007,1008,1014,1015,1016,1017,1024,1025
  ];
  mythical_ids integer[] := array[
    151,251,385,386,489,490,491,492,493,494,647,648,649,719,720,721,801,802,807,808,809,893,1025
  ];
begin
  if to_regclass('public.pokepedia_pokemon') is null then
    raise notice 'wallet_species: pokepedia_pokemon missing; skipping seed';
    return;
  end if;

  insert into public.wallet_species (
    species_id, name, bst, generation, is_legendary, is_mythical, rarity
  )
  select
    p.id,
    p.name,
    coalesce(p.total_base_stat, 0),
    p.generation,
    (p.id = any (legendary_ids) and not (p.id = any (mythical_ids))),
    (p.id = any (mythical_ids)),
    case
      when p.id = any (legendary_ids) then 'legendary'
      when coalesce(p.total_base_stat, 0) >= 540 then 'epic'
      when coalesce(p.total_base_stat, 0) >= 480 then 'rare'
      when coalesce(p.total_base_stat, 0) >= 400 then 'uncommon'
      else 'common'
    end
  from public.pokepedia_pokemon p
  where p.is_default
    and p.id between 1 and 1025
  on conflict (species_id) do update set
    name = excluded.name,
    bst = excluded.bst,
    generation = excluded.generation,
    is_legendary = excluded.is_legendary,
    is_mythical = excluded.is_mythical,
    rarity = excluded.rarity;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. pokedex_catches
-- ---------------------------------------------------------------------------
create table if not exists public.pokedex_catches (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id),
  species_id integer not null references public.wallet_species (species_id),
  is_shiny boolean not null default false,
  ball text not null check (ball in ('poke', 'great', 'ultra', 'master')),
  rarity text not null,
  ledger_id bigint references public.wallet_ledger (id),
  request_id uuid not null unique,
  caught_at timestamptz not null default now()
);

create index if not exists pokedex_catches_coach_caught_at_idx
  on public.pokedex_catches (coach_id, caught_at desc);

comment on table public.pokedex_catches is
  'Personal Trainer Pokédex catches. League-visible SELECT for authenticated; writes via RPC only.';

alter table public.pokedex_catches enable row level security;

revoke all on table public.pokedex_catches from public, anon, authenticated;
grant select on table public.pokedex_catches to authenticated;
grant all on table public.pokedex_catches to service_role;

drop policy if exists pokedex_catches_select_authenticated on public.pokedex_catches;
create policy pokedex_catches_select_authenticated
  on public.pokedex_catches
  for select
  to authenticated
  using (true);

-- ---------------------------------------------------------------------------
-- 5. pickem_predictions (table + RLS now; UI/settlement in phase 2)
-- ---------------------------------------------------------------------------
create table if not exists public.pickem_predictions (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id),
  match_id uuid not null references public.matches (id),
  predicted_winner_id uuid not null references public.teams (id),
  stake integer not null default 0 check (stake between 0 and 100),
  created_at timestamptz default now(),
  settled_at timestamptz,
  correct boolean,
  unique (coach_id, match_id)
);

comment on table public.pickem_predictions is
  'Pick''em stubs for Trainer Wallet phase 2. Select own only; insert RPC comes later.';

alter table public.pickem_predictions enable row level security;

revoke all on table public.pickem_predictions from public, anon, authenticated;
grant select on table public.pickem_predictions to authenticated;
grant all on table public.pickem_predictions to service_role;

drop policy if exists pickem_predictions_select_own on public.pickem_predictions;
create policy pickem_predictions_select_own
  on public.pickem_predictions
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.coaches c
      where c.id = pickem_predictions.coach_id
        and c.user_id = auth.uid()
    )
  );

-- ---------------------------------------------------------------------------
-- Helpers / RPCs
-- ---------------------------------------------------------------------------

-- Uniform integer in [0, p_max) from extensions.gen_random_bytes (rejection sampling).
create or replace function public.wallet_rand_int(p_max integer)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_limit bigint;
  v_raw bigint;
  v_bytes bytea;
begin
  if p_max is null or p_max <= 0 then
    raise exception 'invalid_max';
  end if;

  -- Largest multiple of p_max that fits in 2^32 (avoid modulo bias).
  v_limit := (4294967296 / p_max) * p_max;

  loop
    v_bytes := extensions.gen_random_bytes(4);
    v_raw :=
      get_byte(v_bytes, 0)::bigint * 16777216
      + get_byte(v_bytes, 1)::bigint * 65536
      + get_byte(v_bytes, 2)::bigint * 256
      + get_byte(v_bytes, 3)::bigint;
    exit when v_raw < v_limit;
  end loop;

  return (v_raw % p_max)::integer;
end;
$$;

revoke all on function public.wallet_rand_int(integer) from public, anon, authenticated;
grant execute on function public.wallet_rand_int(integer) to service_role;

create or replace function public.wallet_balance(p_coach_id uuid)
returns integer
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(sum(amount), 0)::integer
  from public.wallet_ledger
  where coach_id = p_coach_id;
$$;

revoke all on function public.wallet_balance(uuid) from public, anon, authenticated;
grant execute on function public.wallet_balance(uuid) to service_role;

create or replace function public.wallet_post_entries(p_entries jsonb)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_entry jsonb;
  v_inserted integer := 0;
  v_reason text;
begin
  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    raise exception 'entries_must_be_array';
  end if;

  for v_entry in select value from jsonb_array_elements(p_entries)
  loop
    v_reason := v_entry ->> 'reason';
    if v_reason = 'ball_purchase' then
      raise exception 'ball_purchase_not_allowed';
    end if;

    insert into public.wallet_ledger (
      coach_id,
      season_id,
      amount,
      reason,
      source_type,
      source_id,
      idempotency_key,
      metadata
    )
    values (
      (v_entry ->> 'coach_id')::uuid,
      nullif(v_entry ->> 'season_id', '')::uuid,
      (v_entry ->> 'amount')::integer,
      v_reason,
      v_entry ->> 'source_type',
      v_entry ->> 'source_id',
      v_entry ->> 'idempotency_key',
      coalesce(v_entry -> 'metadata', '{}'::jsonb)
    )
    on conflict (idempotency_key) do nothing;

    if found then
      v_inserted := v_inserted + 1;
    end if;
  end loop;

  return v_inserted;
end;
$$;

revoke all on function public.wallet_post_entries(jsonb) from public, anon, authenticated;
grant execute on function public.wallet_post_entries(jsonb) to service_role;

create or replace function public.wallet_open_ball(p_ball text, p_request_id uuid)
returns table (
  catch_id uuid,
  species_id integer,
  name text,
  rarity text,
  is_shiny boolean,
  ball text,
  balance integer
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_coach_id uuid;
  v_price integer;
  v_balance integer;
  v_rarity text;
  v_roll integer;
  v_count integer;
  v_offset integer;
  v_species_id integer;
  v_species_name text;
  v_species_rarity text;
  v_shiny boolean;
  v_shiny_denom integer;
  v_ledger_id bigint;
  v_catch_id uuid;
  v_inv integer;
  v_existing record;
begin
  if p_ball is null or p_ball not in ('poke', 'great', 'ultra', 'master') then
    raise exception 'invalid_ball';
  end if;
  if p_request_id is null then
    raise exception 'invalid_request_id';
  end if;

  select c.id into v_coach_id
  from public.coaches c
  where c.user_id = auth.uid()
  limit 1;

  if v_coach_id is null then
    raise exception 'no_coach';
  end if;

  perform pg_advisory_xact_lock(hashtext('wallet:' || v_coach_id::text));

  select
    pc.id,
    pc.species_id,
    ws.name,
    pc.rarity,
    pc.is_shiny,
    pc.ball
  into v_existing
  from public.pokedex_catches pc
  join public.wallet_species ws on ws.species_id = pc.species_id
  where pc.request_id = p_request_id
    and pc.coach_id = v_coach_id;

  if found then
    return query
    select
      v_existing.id,
      v_existing.species_id,
      v_existing.name,
      v_existing.rarity,
      v_existing.is_shiny,
      v_existing.ball,
      public.wallet_balance(v_coach_id);
    return;
  end if;

  if p_ball = 'poke' then
    v_price := 50;
    v_shiny_denom := 128;
  elsif p_ball = 'great' then
    v_price := 125;
    v_shiny_denom := 96;
  elsif p_ball = 'ultra' then
    v_price := 300;
    v_shiny_denom := 64;
  else
    v_price := 0;
    v_shiny_denom := 16;
  end if;

  if p_ball = 'master' then
    select wi.quantity into v_inv
    from public.wallet_inventory wi
    where wi.coach_id = v_coach_id
      and wi.item = 'master_ball'
    for update;

    if coalesce(v_inv, 0) < 1 then
      raise exception 'insufficient_funds';
    end if;

    update public.wallet_inventory
    set quantity = quantity - 1,
        updated_at = now()
    where coach_id = v_coach_id
      and item = 'master_ball';
  else
    v_balance := public.wallet_balance(v_coach_id);
    if v_balance < v_price then
      raise exception 'insufficient_funds';
    end if;

    insert into public.wallet_ledger (
      coach_id,
      amount,
      reason,
      source_type,
      source_id,
      idempotency_key,
      metadata
    )
    values (
      v_coach_id,
      -v_price,
      'ball_purchase',
      'ball',
      p_request_id::text,
      'ball:' || p_request_id::text,
      jsonb_build_object('ball', p_ball)
    )
    returning id into v_ledger_id;
  end if;

  -- Rarity odds in basis points (sum 10000).
  v_roll := public.wallet_rand_int(10000);
  if p_ball = 'poke' then
    if v_roll < 6000 then v_rarity := 'common';
    elsif v_roll < 8800 then v_rarity := 'uncommon';
    elsif v_roll < 9800 then v_rarity := 'rare';
    elsif v_roll < 9980 then v_rarity := 'epic';
    else v_rarity := 'legendary';
    end if;
  elsif p_ball = 'great' then
    if v_roll < 3000 then v_rarity := 'common';
    elsif v_roll < 6700 then v_rarity := 'uncommon';
    elsif v_roll < 9200 then v_rarity := 'rare';
    elsif v_roll < 9850 then v_rarity := 'epic';
    else v_rarity := 'legendary';
    end if;
  elsif p_ball = 'ultra' then
    if v_roll < 800 then v_rarity := 'common';
    elsif v_roll < 3500 then v_rarity := 'uncommon';
    elsif v_roll < 7700 then v_rarity := 'rare';
    elsif v_roll < 9500 then v_rarity := 'epic';
    else v_rarity := 'legendary';
    end if;
  else
    v_rarity := 'legendary';
  end if;

  select count(*)::integer into v_count
  from public.wallet_species ws
  where ws.rarity = v_rarity;

  if coalesce(v_count, 0) = 0 then
    raise exception 'pool_empty';
  end if;

  v_offset := public.wallet_rand_int(v_count);

  select ws.species_id, ws.name, ws.rarity
  into v_species_id, v_species_name, v_species_rarity
  from public.wallet_species ws
  where ws.rarity = v_rarity
  order by ws.species_id
  offset v_offset
  limit 1;

  if v_species_id is null then
    raise exception 'pool_empty';
  end if;

  v_shiny := public.wallet_rand_int(v_shiny_denom) = 0;

  insert into public.pokedex_catches (
    coach_id,
    species_id,
    is_shiny,
    ball,
    rarity,
    ledger_id,
    request_id
  )
  values (
    v_coach_id,
    v_species_id,
    v_shiny,
    p_ball,
    v_species_rarity,
    v_ledger_id,
    p_request_id
  )
  returning id into v_catch_id;

  return query
  select
    v_catch_id,
    v_species_id,
    v_species_name,
    v_species_rarity,
    v_shiny,
    p_ball,
    public.wallet_balance(v_coach_id);
end;
$$;

revoke all on function public.wallet_open_ball(text, uuid) from public, anon;
grant execute on function public.wallet_open_ball(text, uuid) to authenticated;
grant execute on function public.wallet_open_ball(text, uuid) to service_role;

create or replace function public.wallet_leaderboard(p_limit integer default 25)
returns table (
  coach_id uuid,
  display_name text,
  balance integer,
  catches bigint,
  unique_species bigint,
  shinies bigint,
  legendaries bigint
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with balances as (
    select wl.coach_id, coalesce(sum(wl.amount), 0)::integer as balance
    from public.wallet_ledger wl
    group by wl.coach_id
  ),
  catch_stats as (
    select
      pc.coach_id,
      count(*)::bigint as catches,
      count(distinct pc.species_id)::bigint as unique_species,
      count(*) filter (where pc.is_shiny)::bigint as shinies,
      count(*) filter (where pc.rarity = 'legendary')::bigint as legendaries
    from public.pokedex_catches pc
    group by pc.coach_id
  )
  select
    c.id as coach_id,
    coalesce(c.coach_name, c.display_name) as display_name,
    coalesce(b.balance, 0) as balance,
    coalesce(cs.catches, 0) as catches,
    coalesce(cs.unique_species, 0) as unique_species,
    coalesce(cs.shinies, 0) as shinies,
    coalesce(cs.legendaries, 0) as legendaries
  from public.coaches c
  left join balances b on b.coach_id = c.id
  left join catch_stats cs on cs.coach_id = c.id
  where coalesce(b.balance, 0) > 0
     or coalesce(cs.catches, 0) > 0
  order by coalesce(b.balance, 0) desc, coalesce(cs.unique_species, 0) desc, c.id
  limit greatest(coalesce(p_limit, 25), 1);
$$;

revoke all on function public.wallet_leaderboard(integer) from public, anon;
grant execute on function public.wallet_leaderboard(integer) to authenticated;
grant execute on function public.wallet_leaderboard(integer) to service_role;
