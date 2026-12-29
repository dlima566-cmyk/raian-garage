-- ============================================================
-- Raian Garage — schema Supabase (rode inteiro no SQL Editor)
-- Segurança: RLS em tudo. Público (anon) NÃO lê tabelas:
-- só chama get_public_shop() e submit_booking().
-- A chave anon pode ir no site; service_role NUNCA no front.
-- ============================================================

create extension if not exists pgcrypto;

-- Perfis da equipe (ligados ao Auth)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  role text not null check (role in ('dono','socio')),
  created_at timestamptz default now()
);

-- Estado operacional da loja (config, serviços, clientes, ordens, financeiro…)
-- Uma linha só: loja única, equipe de 2 pessoas. Só dono/sócio acessam.
create table if not exists public.app_state (
  id int primary key check (id = 1),
  data jsonb not null,
  updated_at timestamptz default now()
);

-- Solicitações vindas do link público
create table if not exists public.booking_requests (
  id uuid primary key default gen_random_uuid(),
  client_name text not null check (char_length(client_name) between 2 and 80),
  whatsapp text not null check (whatsapp ~ '^[0-9]{10,13}$'),
  vehicle text not null check (char_length(vehicle) between 2 and 60),
  plate text default '',
  service_id text not null,
  date date not null,
  time time not null,
  status text not null default 'pendente' check (status in ('pendente','confirmada','recusada')),
  created_at timestamptz default now()
);

alter table public.profiles enable row level security;
alter table public.app_state enable row level security;
alter table public.booking_requests enable row level security;

-- Quem é da equipe?
create or replace function public.is_team()
returns boolean language sql security definer set search_path = public stable as $$
  select exists (select 1 from public.profiles where id = auth.uid());
$$;
create or replace function public.is_owner()
returns boolean language sql security definer set search_path = public stable as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'dono');
$$;

-- policies (recria sem erro se rodar de novo)
drop policy if exists "perfil proprio" on public.profiles;
create policy "perfil proprio" on public.profiles
  for select to authenticated using (id = auth.uid() or public.is_owner());
drop policy if exists "dono gerencia perfis" on public.profiles;
create policy "dono gerencia perfis" on public.profiles
  for all to authenticated using (public.is_owner()) with check (public.is_owner());

drop policy if exists "equipe le estado" on public.app_state;
create policy "equipe le estado" on public.app_state
  for select to authenticated using (public.is_team());
drop policy if exists "equipe salva estado" on public.app_state;
create policy "equipe salva estado" on public.app_state
  for insert to authenticated with check (public.is_team());
drop policy if exists "equipe atualiza estado" on public.app_state;
create policy "equipe atualiza estado" on public.app_state
  for update to authenticated using (public.is_team()) with check (public.is_team());
-- sem policy de delete: ninguém apaga o estado pelo app

drop policy if exists "equipe le solicitacoes" on public.booking_requests;
create policy "equipe le solicitacoes" on public.booking_requests
  for select to authenticated using (public.is_team());
drop policy if exists "equipe atualiza solicitacoes" on public.booking_requests;
create policy "equipe atualiza solicitacoes" on public.booking_requests
  for update to authenticated using (public.is_team()) with check (public.is_team());
drop policy if exists "dono apaga solicitacoes" on public.booking_requests;
create policy "dono apaga solicitacoes" on public.booking_requests
  for delete to authenticated using (public.is_owner());
-- anon NÃO tem policy: só entra pela função submit_booking abaixo

-- ---------- vitrine pública (sem dados internos) ----------
create or replace function public.get_public_shop()
returns jsonb language plpgsql security definer set search_path = public stable as $$
declare st jsonb;
begin
  select data into st from public.app_state where id = 1;
  if st is null then return null; end if;
  return jsonb_build_object(
    'settings', st->'settings',
    'services', coalesce((select jsonb_agg(s) from jsonb_array_elements(st->'services') s
                          where coalesce((s->>'active')::boolean, true)), '[]'::jsonb),
    -- ocupação anonimizada: só data/hora/serviço/status, sem nome/telefone/placa
    'bookings', coalesce((select jsonb_agg(jsonb_build_object(
        'date', b->>'date', 'time', b->>'time', 'serviceId', b->>'serviceId', 'status', b->>'status'))
      from jsonb_array_elements(st->'bookings') b where b->>'status' = 'confirmada'), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object(
        'date', o->>'date', 'time', o->>'time', 'items', o->'items', 'status', o->>'status'))
      from jsonb_array_elements(st->'orders') o
      where o->>'status' not in ('entregue','cancelada')), '[]'::jsonb)
  );
end $$;

-- ---------- solicitação pública com validação no servidor ----------
create or replace function public.submit_booking(
  p_client_name text, p_whatsapp text, p_vehicle text, p_plate text,
  p_service_id text, p_date date, p_time time)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  st jsonb; cfg jsonb; svc jsonb; dur int; cap int;
  start_min int; end_min int; busy int; new_id uuid;
begin
  select data into st from public.app_state where id = 1;
  if st is null then raise exception 'Loja ainda nao configurada'; end if;
  cfg := st->'settings';
  select s into svc from jsonb_array_elements(st->'services') s
   where s->>'id' = p_service_id and coalesce((s->>'active')::boolean, true);
  if svc is null then raise exception 'Servico invalido'; end if;
  dur := coalesce((svc->>'durationMin')::int, 60);
  cap := coalesce((cfg->>'capacity')::int, 2);
  if not (cfg->'openDays' @> to_jsonb(extract(dow from p_date)::int)) then
    raise exception 'Fechado neste dia'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(cfg->'blocked','[]'::jsonb)) b
             where b->>'date' = p_date::text) then
    raise exception 'Data bloqueada'; end if;
  start_min := extract(hour from p_time)::int * 60 + extract(minute from p_time)::int;
  end_min := start_min + dur;
  if start_min < (split_part(cfg->>'open',':',1)::int*60 + split_part(cfg->>'open',':',2)::int)
     or end_min > (split_part(cfg->>'close',':',1)::int*60 + split_part(cfg->>'close',':',2)::int) then
    raise exception 'Horario fora do funcionamento'; end if;
  if start_min < (split_part(cfg->>'lunchEnd',':',1)::int*60 + split_part(cfg->>'lunchEnd',':',2)::int)
     and end_min > (split_part(cfg->>'lunchStart',':',1)::int*60 + split_part(cfg->>'lunchStart',':',2)::int) then
    raise exception 'Horario de almoco'; end if;
  if (p_date + p_time) < now() + make_interval(mins => coalesce((cfg->>'minAdvanceMin')::int, 60)) then
    raise exception 'Horario muito proximo ou no passado'; end if;
  -- capacidade: reservas confirmadas + ordens abertas sobrepostas
  select count(*) into busy from (
    select (split_part(b->>'time',':',1)::int*60 + split_part(b->>'time',':',2)::int) as s0,
           coalesce((select (x->>'durationMin')::int from jsonb_array_elements(st->'services') x
                     where x->>'id' = b->>'serviceId'), 60) as d0
      from jsonb_array_elements(st->'bookings') b
     where b->>'date' = p_date::text and b->>'status' = 'confirmada'
    union all
    select (split_part(o->>'time',':',1)::int*60 + split_part(o->>'time',':',2)::int),
           coalesce((select sum(coalesce((x->>'durationMin')::int,60))
                       from jsonb_array_elements(st->'services') x
                      where x->>'id' in (select jsonb_array_elements_text(o->'items'))), 60)
      from jsonb_array_elements(st->'orders') o
     where o->>'date' = p_date::text and o->>'status' not in ('entregue','cancelada')
  ) occ where occ.s0 < end_min and start_min < occ.s0 + occ.d0;
  if busy >= cap then raise exception 'Horario lotado'; end if;

  insert into public.booking_requests (client_name, whatsapp, vehicle, plate, service_id, date, time)
  values (trim(p_client_name), regexp_replace(p_whatsapp, '\D', '', 'g'),
          trim(p_vehicle), upper(coalesce(p_plate,'')), p_service_id, p_date, p_time)
  returning id into new_id;
  return new_id;
end $$;

revoke all on function public.get_public_shop() from public;
revoke all on function public.submit_booking(text,text,text,text,text,date,time) from public;
grant execute on function public.get_public_shop() to anon, authenticated;
grant execute on function public.submit_booking(text,text,text,text,text,date,time) to anon, authenticated;

-- ---------- fotos do checklist (bucket privado) ----------
insert into storage.buckets (id, name, public)
values ('checklist-photos', 'checklist-photos', false)
on conflict (id) do nothing;

drop policy if exists "equipe le fotos" on storage.objects;
create policy "equipe le fotos" on storage.objects
  for select to authenticated using (bucket_id = 'checklist-photos' and public.is_team());
drop policy if exists "equipe envia fotos" on storage.objects;
create policy "equipe envia fotos" on storage.objects
  for insert to authenticated with check (bucket_id = 'checklist-photos' and public.is_team());
drop policy if exists "dono apaga fotos" on storage.objects;
create policy "dono apaga fotos" on storage.objects
  for delete to authenticated using (bucket_id = 'checklist-photos' and public.is_owner());

-- ---------- seed: loja, serviços e horários reais ----------
insert into public.app_state (id, data) values (1, jsonb_build_object(
  'settings', jsonb_build_object(
    'name','Raian Garage','subtitle','Estética Automotiva',
    'whatsapp','84994774427','address','Rua das Pereiras, Manimbu',
    'cnpj','','email','',
    'openDays', jsonb_build_array(0,6),
    'open','07:00','close','18:00','lunchStart','12:00','lunchEnd','13:30',
    'capacity',2,'slotMinutes',30,'minAdvanceMin',60,'windowDays',30,
    'blocked', jsonb_build_array(),'generalCommission',10,
    'goals', jsonb_build_object('daily',400,'monthly',6000),'priceNotice',true),
  'services', jsonb_build_array(
    jsonb_build_object('id','lav-basica','name','Lavagem básica','price',50,'durationMin',60,'active',true,'commission',null),
    jsonb_build_object('id','lav-premium','name','Lavagem premium','price',90,'durationMin',120,'active',true,'commission',null),
    jsonb_build_object('id','cera','name','Cera na pintura','price',120,'durationMin',120,'active',true,'commission',null),
    jsonb_build_object('id','plasticos','name','Proteção dos plásticos','price',80,'durationMin',60,'active',true,'commission',null),
    jsonb_build_object('id','interna','name','Limpeza interna completa','price',180,'durationMin',180,'active',true,'commission',null)),
  'clients', jsonb_build_array(),'bookings', jsonb_build_array(),
  'orders', jsonb_build_array(),'finance', jsonb_build_array(),'followupsDone', jsonb_build_array()
)) on conflict (id) do nothing;

-- ============================================================
-- DEPOIS de criar os usuários em Authentication → Users
-- (raian e ruan, com e-mail e senha), rode trocando os UUIDs
-- (copie de Authentication → Users → coluna UID):
--
-- insert into public.profiles (id, name, role) values
--   ('UUID-DO-RAIAN', 'Raian', 'dono'),
--   ('UUID-DO-RUAN',  'Ruan',  'socio')
-- on conflict (id) do update set name = excluded.name, role = excluded.role;
-- ============================================================
