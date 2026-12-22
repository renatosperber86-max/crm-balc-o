-- =====================================================================
-- CRM Balcão — DISPAROS (uma mensagem para vários clientes)
-- Cole este arquivo inteiro no Supabase: SQL Editor > New query > Run
-- Rode DEPOIS do schema.sql. Pode rodar mais de uma vez sem estragar nada.
-- =====================================================================
-- Quem pode: gerente (para os clientes que ele enxerga) e administrador.
-- Cada gerente vê só os disparos que ele criou; o administrador vê todos.
-- As telas só leem estas tabelas. Criar, pausar e cancelar passa pelas
-- funções abaixo; quem envia é o servidor (/api/automacao), aos poucos.
-- =====================================================================

-- cliente que pediu para não receber mais disparos
alter table public.clientes add column if not exists nao_disparo boolean not null default false;
alter table public.clientes add column if not exists nao_disparo_em timestamptz;

create table if not exists public.disparos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  criado_por uuid references public.perfis(id) on delete set null,
  nome text not null,
  modelo text not null default '',          -- nome do modelo aprovado na Meta (vazio no modo de teste)
  idioma text not null default 'pt_BR',
  categoria text not null default 'MARKETING',
  corpo text not null,                      -- texto da mensagem, com {{1}}, {{2}}... e {nome}
  params jsonb not null default '[]'::jsonb,-- valor de cada {{n}}, em ordem; pode ter {nome}
  preco numeric(10,4) not null default 0,   -- preço estimado por mensagem
  teste boolean not null default false,     -- WhatsApp não conectado: fica só no CRM
  status text not null default 'agendado' check (status in ('agendado','enviando','pausado','concluido','cancelado')),
  motivo text not null default '',          -- por que pausou sozinho
  total int not null default 0,
  enviar_em timestamptz not null default now(),
  concluido_em timestamptz,
  criado_em timestamptz not null default now()
);
create index if not exists disparos_emp_idx on public.disparos(empresa_id, criado_em desc);
create index if not exists disparos_ativos_idx on public.disparos(enviar_em) where status in ('agendado','enviando');

create table if not exists public.disparo_envios (
  id uuid primary key default gen_random_uuid(),
  disparo_id uuid not null references public.disparos(id) on delete cascade,
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  cliente_id uuid references public.clientes(id) on delete set null,
  mensagem_id uuid references public.mensagens(id) on delete set null,
  status text not null default 'pendente' check (status in ('pendente','enviando','enviada','erro','pulada','cancelada')),
  erro text,
  pego_em timestamptz,
  enviado_em timestamptz,
  unique (disparo_id, cliente_id)
);
create index if not exists disparo_envios_idx on public.disparo_envios(disparo_id, status);
create index if not exists disparo_envios_cli_idx on public.disparo_envios(cliente_id);
create index if not exists disparo_envios_msg_idx on public.disparo_envios(mensagem_id);

-- guarda a data em que o cliente saiu da lista
create or replace function public.cliente_nao_disparo() returns trigger
language plpgsql as $$
begin
  if new.nao_disparo is distinct from old.nao_disparo then
    new.nao_disparo_em := case when new.nao_disparo then now() end;
  end if;
  return new;
end $$;
drop trigger if exists cliente_nao_disparo on public.clientes;
create trigger cliente_nao_disparo before update of nao_disparo on public.clientes
  for each row execute function public.cliente_nao_disparo();

-- ---------- regras de acesso ----------
alter table public.disparos enable row level security;
alter table public.disparo_envios enable row level security;
revoke all on public.disparos, public.disparo_envios from anon, authenticated;

create or replace function public.pode_ver_disparo(p_disparo uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.disparos d where d.id = p_disparo
    and public.lider_da_empresa(d.empresa_id) and (d.criado_por = auth.uid() or public.meu_papel() = 'admin'))
$$;
drop policy if exists disparos_ver on public.disparos;
create policy disparos_ver on public.disparos for select to authenticated
  using (public.lider_da_empresa(empresa_id) and (criado_por = auth.uid() or public.meu_papel() = 'admin'));
drop policy if exists disparo_envios_ver on public.disparo_envios;
create policy disparo_envios_ver on public.disparo_envios for select to authenticated
  using (public.pode_ver_disparo(disparo_id));
grant select on public.disparos, public.disparo_envios to authenticated;
grant all on public.disparos, public.disparo_envios to service_role;

-- ---------- ações das telas ----------
-- Cria o disparo e a lista de quem recebe. O banco confere cada contato:
-- fica de fora quem não é visível para quem criou, quem está sem WhatsApp,
-- quem está bloqueado e quem pediu para sair.
create or replace function public.criar_disparo(p_empresa uuid, p_nome text, p_modelo text, p_idioma text, p_categoria text,
  p_corpo text, p_params jsonb, p_preco numeric, p_enviar_em timestamptz, p_clientes uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare did uuid; n int; vars int; em_teste boolean;
begin
  if not coalesce(public.lider_da_empresa(p_empresa), false) then raise exception 'Só gerente ou administrador pode fazer disparos.'; end if;
  if coalesce(trim(p_nome), '') = '' then raise exception 'Dê um nome ao disparo.'; end if;
  if coalesce(trim(p_corpo), '') = '' then raise exception 'Escreva a mensagem.'; end if;
  if coalesce(array_length(p_clientes, 1), 0) = 0 then raise exception 'Escolha pelo menos um cliente.'; end if;
  if array_length(p_clientes, 1) > 5000 then raise exception 'O limite é de 5.000 clientes por disparo. Divida em mais de um.'; end if;
  em_teste := not exists (select 1 from public.whatsapp_contas where empresa_id = p_empresa and ativo);
  if not em_teste and coalesce(trim(p_modelo), '') = '' then raise exception 'Escolha um modelo aprovado pela Meta.'; end if;
  if jsonb_typeof(coalesce(p_params, '[]'::jsonb)) <> 'array' then raise exception 'Campos da mensagem inválidos.'; end if;
  select count(distinct m[1]) into vars from regexp_matches(p_corpo, '\{\{\s*(\d+)\s*\}\}', 'g') m;
  if vars <> jsonb_array_length(coalesce(p_params, '[]'::jsonb))
     or exists (select 1 from jsonb_array_elements_text(coalesce(p_params, '[]'::jsonb)) x where trim(x) = '') then
    raise exception 'Preencha todos os campos da mensagem.';
  end if;
  insert into public.disparos (empresa_id, criado_por, nome, modelo, idioma, categoria, corpo, params, preco, teste, enviar_em)
  values (p_empresa, auth.uid(), left(trim(p_nome), 120), case when em_teste then '' else trim(p_modelo) end, coalesce(nullif(trim(p_idioma), ''), 'pt_BR'),
    coalesce(nullif(trim(p_categoria), ''), 'MARKETING'), left(p_corpo, 4096), coalesce(p_params, '[]'::jsonb),
    case when em_teste then 0 else greatest(0, coalesce(p_preco, 0)) end, em_teste, greatest(now(), coalesce(p_enviar_em, now())))
  returning id into did;
  insert into public.disparo_envios (disparo_id, empresa_id, cliente_id)
  select did, p_empresa, k.id from public.clientes k
  where k.id = any(p_clientes) and k.empresa_id = p_empresa
    and coalesce(k.whatsapp, '') <> '' and not k.bloqueado and not k.nao_disparo
    and (k.responsavel_id is null or public.pode_ver_pessoa(k.responsavel_id));
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Nenhum dos clientes escolhidos pode receber: confira se têm WhatsApp e se não saíram da lista.'; end if;
  update public.disparos set total = n where id = did;
  return did;
end $$;

create or replace function public.controlar_disparo(p_disparo uuid, p_acao text) returns void
language plpgsql security definer set search_path = public as $$
declare d public.disparos;
begin
  if not public.pode_ver_disparo(p_disparo) then raise exception 'Disparo não encontrado.'; end if;
  select * into d from public.disparos where id = p_disparo for update;
  if p_acao = 'pausar' and d.status in ('agendado','enviando') then
    update public.disparos set status = 'pausado', motivo = '' where id = d.id;
  elsif p_acao = 'continuar' and d.status = 'pausado' then
    update public.disparos set status = 'agendado', motivo = '' where id = d.id;
  elsif p_acao = 'cancelar' and d.status in ('agendado','enviando','pausado') then
    update public.disparos set status = 'cancelado', concluido_em = now() where id = d.id;
    update public.disparo_envios set status = 'cancelada' where disparo_id = d.id and status = 'pendente';
  else raise exception 'Esse disparo já mudou. Atualize a tela.'; end if;
end $$;

-- Números de cada disparo. "respostas" = clientes que escreveram em até 3 dias depois de receber.
create or replace function public.resumo_disparos(p_empresa uuid) returns table (
  disparo_id uuid, pendentes bigint, enviadas bigint, entregues bigint, lidas bigint, erros bigint, puladas bigint, respostas bigint, sairam bigint)
language sql stable security definer set search_path = public as $$
  select e.disparo_id,
    count(*) filter (where e.status in ('pendente','enviando')),
    count(*) filter (where e.status = 'enviada' and coalesce(m.status, '') <> 'erro'),
    count(*) filter (where e.status = 'enviada' and m.status in ('entregue','lida')),
    count(*) filter (where e.status = 'enviada' and m.status = 'lida'),
    count(*) filter (where e.status = 'erro' or (e.status = 'enviada' and m.status = 'erro')),
    count(*) filter (where e.status in ('pulada','cancelada')),
    count(*) filter (where e.status = 'enviada' and exists (select 1 from public.mensagens r where r.conversa_id = m.conversa_id
      and r.direcao = 'in' and r.criado_em > e.enviado_em and r.criado_em < e.enviado_em + interval '3 days')),
    count(*) filter (where e.status = 'enviada' and k.nao_disparo and k.nao_disparo_em > e.enviado_em and k.nao_disparo_em < e.enviado_em + interval '3 days')
  from public.disparo_envios e
  join public.disparos d on d.id = e.disparo_id
  left join public.mensagens m on m.id = e.mensagem_id
  left join public.clientes k on k.id = e.cliente_id
  where d.empresa_id = p_empresa and public.lider_da_empresa(p_empresa)
    and (d.criado_por = auth.uid() or public.meu_papel() = 'admin')
  group by e.disparo_id
$$;

-- ---------- ações do servidor ----------
-- Reserva os próximos envios de um disparo (nunca o mesmo duas vezes, mesmo
-- com dois servidores ao mesmo tempo). Sem mais nada a enviar, conclui e avisa.
create or replace function public.pegar_envios(p_disparo uuid, p_limite int) returns setof public.disparo_envios
language plpgsql security definer set search_path = public as $$
declare d public.disparos; n int;
begin
  select * into d from public.disparos where id = p_disparo for update;
  if d.id is null or d.status not in ('agendado','enviando') or d.enviar_em > now() then return; end if;
  if d.status = 'agendado' then update public.disparos set status = 'enviando' where id = d.id; end if;
  -- o servidor caiu no meio: não dá para saber se saiu, então não manda de novo (evita cobrar e incomodar duas vezes)
  update public.disparo_envios set status = 'erro', erro = 'O envio foi interrompido. Não foi repetido para o cliente não receber duas vezes.'
    where disparo_id = d.id and status = 'enviando' and pego_em < now() - interval '10 minutes';
  return query
    update public.disparo_envios e set status = 'enviando', pego_em = now()
    where e.id in (select x.id from public.disparo_envios x where x.disparo_id = d.id and x.status = 'pendente'
                   order by x.id limit greatest(1, least(p_limite, 50)) for update skip locked)
    returning e.*;
  get diagnostics n = row_count;
  if n = 0 and not exists (select 1 from public.disparo_envios where disparo_id = d.id and status = 'enviando') then
    update public.disparos set status = 'concluido', concluido_em = now() where id = d.id;
    perform public.notificar(d.criado_por, d.empresa_id, 'info', 'Disparo concluído: ' || d.nome,
      (select count(*) filter (where status = 'enviada') || ' de ' || d.total || ' enviada(s)' from public.disparo_envios where disparo_id = d.id), 'disparo:' || d.id);
  end if;
end $$;

-- O servidor pausa quando o erro vale para todos (token vencido, modelo recusado...)
create or replace function public.pausar_disparo_erro(p_disparo uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare d public.disparos;
begin
  update public.disparos set status = 'pausado', motivo = left(p_motivo, 300)
    where id = p_disparo and status in ('agendado','enviando') returning * into d;
  if d.id is not null then
    perform public.notificar(d.criado_por, d.empresa_id, 'alerta', 'Disparo pausado: ' || d.nome, p_motivo, 'disparo:' || d.id);
  end if;
end $$;

-- Conversa do cliente para o disparo. Se não existir, nasce encerrada: não entra
-- na fila nem no rodízio, e só aparece como atendimento se o cliente responder.
create or replace function public.conversa_do_disparo(p_cliente uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  insert into public.conversas (empresa_id, cliente_id, responsavel_id, status, encerrada_em)
  select k.empresa_id, k.id, k.responsavel_id, 'encerrada', now() from public.clientes k where k.id = p_cliente
  on conflict (cliente_id) do nothing;
  select id into cid from public.conversas where cliente_id = p_cliente;
  return cid;
end $$;

do $$
declare f text;
begin
  foreach f in array array['pode_ver_disparo(uuid)','criar_disparo(uuid,text,text,text,text,text,jsonb,numeric,timestamptz,uuid[])',
    'controlar_disparo(uuid,text)','resumo_disparos(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
  foreach f in array array['pegar_envios(uuid,int)','pausar_disparo_erro(uuid,text)','conversa_do_disparo(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
select 'Tudo certo! Disparos instalados.' as resultado;
