// Full schema. Every statement is idempotent so it runs safely on every boot.

export const SCHEMA_SQL = /* sql */ `
create table if not exists kv (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- GPS trail ---------------------------------------------------------------
create table if not exists location_point (
  id bigserial primary key,
  ts timestamptz not null,
  lat double precision not null,
  lon double precision not null,
  accuracy_m real,
  speed_mps real,
  altitude_m real,
  motion text[] not null default '{}',
  battery real,
  source text not null default 'overland',
  received_at timestamptz not null default now()
);
create unique index if not exists location_point_src_ts on location_point (source, ts);
create index if not exists location_point_ts on location_point (ts);

-- Places you tag (home, work, gym...) -------------------------------------
create table if not exists place (
  id serial primary key,
  name text not null,
  kind text not null default 'other' check (kind in ('home','work','other')),
  lat double precision not null,
  lon double precision not null,
  radius_m real not null default 120,
  created_at timestamptz not null default now()
);

create table if not exists geocode_cache (
  key text primary key,
  name text not null,
  created_at timestamptz not null default now()
);

-- Per-day computed activity, cached for past days -------------------------
create table if not exists day_cache (
  day date primary key,
  payload jsonb not null,
  computed_at timestamptz not null default now()
);

-- WHOOP -------------------------------------------------------------------
create table if not exists whoop_token (
  id int primary key default 1 check (id = 1),
  access_token text not null,
  refresh_token text not null,
  expires_at timestamptz not null,
  whoop_user_id bigint,
  updated_at timestamptz not null default now()
);

create table if not exists whoop_cycle (
  id bigint primary key,
  start_at timestamptz not null,
  end_at timestamptz,
  strain real,
  kilojoule real,
  avg_hr int,
  max_hr int,
  score_state text,
  raw jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists whoop_cycle_start on whoop_cycle (start_at);
alter table whoop_cycle add column if not exists steps int;
update whoop_cycle set steps = coalesce((raw->>'step_count')::numeric, (raw->'score'->>'step_count')::numeric)::int
  where steps is null and coalesce(raw->>'step_count', raw->'score'->>'step_count') is not null;

create table if not exists whoop_sleep (
  id uuid primary key,
  cycle_id bigint,
  start_at timestamptz not null,
  end_at timestamptz not null,
  nap boolean not null default false,
  performance_pct real,
  efficiency_pct real,
  consistency_pct real,
  respiratory_rate real,
  in_bed_ms bigint,
  awake_ms bigint,
  light_ms bigint,
  deep_ms bigint,
  rem_ms bigint,
  disturbances int,
  score_state text,
  raw jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists whoop_sleep_end on whoop_sleep (end_at);

create table if not exists whoop_recovery (
  cycle_id bigint primary key,
  sleep_id uuid,
  recovery_score real,
  resting_hr real,
  hrv_ms real,
  spo2_pct real,
  skin_temp_c real,
  score_state text,
  created_at timestamptz,
  raw jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists whoop_workout (
  id uuid primary key,
  start_at timestamptz not null,
  end_at timestamptz not null,
  sport_name text,
  strain real,
  avg_hr int,
  max_hr int,
  kilojoule real,
  distance_m real,
  score_state text,
  raw jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists whoop_workout_start on whoop_workout (start_at);

-- Food tracking was removed in v2
drop table if exists food_entry;
drop table if exists food_preset;

-- Categories: what your time is spent on -------------------------------
create table if not exists category (
  id serial primary key,
  key text unique,
  name text not null,
  color text not null,
  sort int not null default 100,
  system boolean not null default false,
  created_at timestamptz not null default now()
);
insert into category (key, name, color, sort, system) values
  ('sleep', 'Sleep', '#9887ef', 0, true),
  ('home', 'Home', '#00a888', 10, false),
  ('work', 'Work', '#e24d8b', 20, false),
  ('gym', 'Gym', '#e76624', 30, false),
  ('social', 'Social', '#0aac23', 40, false),
  ('food', 'Food & drink', '#eb6263', 50, false),
  ('other', 'Other places', '#a6abb4', 60, false),
  ('driving', 'Driving', '#338ced', 80, true),
  ('walking', 'Walking', '#d28e05', 85, true),
  ('elsewhere', 'Unlabelled', '#5c6068', 90, true),
  ('unknown', 'No data', '#2b2d31', 99, true)
on conflict (key) do nothing;

alter table place add column if not exists category_id int references category(id) on delete set null;
update place set category_id = (select id from category c where c.key = place.kind)
  where category_id is null and kind in ('home', 'work');
update place set category_id = (select id from category c where c.key = 'other') where category_id is null;

-- IBEW 353 apprenticeship hours ------------------------------------------
create table if not exists appr_month (       -- hours before the weekly log (from pay stubs)
  key text primary key,                        -- 'orientation' or 'YYYY-MM'
  label text not null,
  dates text,
  hours numeric not null,
  sort int not null default 0
);
create table if not exists appr_week (        -- actual hours per Mon–Fri week
  week date primary key,
  hours numeric not null,
  note text,
  updated_at timestamptz not null default now()
);
create table if not exists appr_dayoff (      -- your own days off (vacation, shutdown); stat holidays are computed
  day date primary key,
  label text not null default 'Day off'
);
create table if not exists appr_school (      -- booked trade school blocks
  level int primary key,
  start_date date not null,
  end_date date not null
);
`;
