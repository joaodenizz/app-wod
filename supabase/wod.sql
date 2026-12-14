-- woD — tabelas do app PWA (prefixo wod_)
-- Idempotente: pode rodar mais de uma vez no SQL Editor do Supabase.
--
-- Modelo:
--   wod_workouts  treinos montados pelo professor (+ espelho do WOD CrossFit)
--   wod_schedule  treinos liberados por data, com pontuação e snapshot do
--                 treino (assim qualquer treino da biblioteca pode ser
--                 liberado sem existir nesta tabela)
--   wod_results   resultados registrados pelos alunos (nome + resultado do timer)
--   wod_settings  senha do professor (hash SHA-256, criada no 1º acesso)
--
-- RLS (simples e documentada):
--   * Leitura pública em tudo (o aluno abre pelo link, sem conta).
--   * Escrita anon controlada: o app confere a senha do professor antes de
--     montar/liberar/excluir, mas quem tiver a anon key consegue escrever
--     direto na API. É o compromisso simples desta fase — não guarde nada
--     sensível nestas tabelas.
--   * wod_settings: anon só INSERE a senha (1º acesso); sem update/delete,
--     então a senha não pode ser trocada pelo app. Para resetar, apague a
--     linha professor_password no painel (Table Editor) e crie outra.
--   * wod_results: anon só insere e lê (resultado não se edita pelo app).

create extension if not exists pgcrypto;

create table if not exists public.wod_workouts (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'professor',
  name text not null,
  format text not null default 'For Time',
  prescription text not null default '',
  notes text not null default '',
  source_url text not null default '',
  wod_date date,
  external_key text unique,
  timer_minutes int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.wod_workouts
  add column if not exists timer_minutes int not null default 0;

create table if not exists public.wod_schedule (
  id uuid primary key default gen_random_uuid(),
  workout_snapshot jsonb not null,
  date date not null,
  points int not null default 100,
  note text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists wod_schedule_date_idx
  on public.wod_schedule (date);

create table if not exists public.wod_results (
  id uuid primary key default gen_random_uuid(),
  workout_id text not null default '',
  workout_name text not null default '',
  schedule_id uuid references public.wod_schedule (id) on delete set null,
  student_name text not null,
  score text not null default '',
  level text not null default '',
  points int not null default 0,
  date date not null,
  created_at timestamptz not null default now()
);
create index if not exists wod_results_schedule_idx
  on public.wod_results (schedule_id);
create index if not exists wod_results_created_idx
  on public.wod_results (created_at desc);

create table if not exists public.wod_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

alter table public.wod_workouts enable row level security;
alter table public.wod_schedule enable row level security;
alter table public.wod_results  enable row level security;
alter table public.wod_settings enable row level security;

-- Recria as policies (idempotente)
drop policy if exists wod_workouts_read   on public.wod_workouts;
drop policy if exists wod_workouts_write  on public.wod_workouts;
drop policy if exists wod_schedule_read   on public.wod_schedule;
drop policy if exists wod_schedule_write  on public.wod_schedule;
drop policy if exists wod_results_read    on public.wod_results;
drop policy if exists wod_results_insert  on public.wod_results;
drop policy if exists wod_settings_read   on public.wod_settings;
drop policy if exists wod_settings_insert on public.wod_settings;

create policy wod_workouts_read on public.wod_workouts
  for select to anon, authenticated using (true);
create policy wod_workouts_write on public.wod_workouts
  for all to anon, authenticated
  using (source in ('professor', 'crossfit_wod'))
  with check (source in ('professor', 'crossfit_wod'));

create policy wod_schedule_read on public.wod_schedule
  for select to anon, authenticated using (true);
create policy wod_schedule_write on public.wod_schedule
  for all to anon, authenticated using (true) with check (true);

create policy wod_results_read on public.wod_results
  for select to anon, authenticated using (true);
create policy wod_results_insert on public.wod_results
  for insert to anon, authenticated with check (true);

create policy wod_settings_read on public.wod_settings
  for select to anon, authenticated using (true);
create policy wod_settings_insert on public.wod_settings
  for insert to anon, authenticated
  with check (key = 'professor_password');
