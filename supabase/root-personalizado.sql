-- =====================================================================
-- CRM Balcão — ROOT PERSONALIZADO (telas editadas pelo administrador)
-- Cole este arquivo inteiro no Supabase: SQL Editor > New query > Run
-- Rode DEPOIS do schema.sql. Pode rodar mais de uma vez sem estragar nada.
-- =====================================================================
-- O que é:
--   O "Padrão" é o jeito original das telas e nunca muda (não fica salvo
--   aqui: ele é o próprio código do sistema).
--   Cada "root" (Root 2, Root 3...) guarda só as diferenças em relação ao
--   padrão: itens escondidos, ordem trocada e itens flutuantes.
--   Esconder um item não apaga nada: ele continua guardado e volta com
--   um clique.
--   Cada loja (empresa) pode usar o Padrão ou um dos roots.
-- Quem pode:
--   Só o administrador cria, edita, apaga e escolhe o root de cada loja.
--   Gerentes e funcionários só leem o root da própria loja (para as telas
--   aparecerem do jeito escolhido).
-- =====================================================================

create table if not exists public.roots (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  layout jsonb not null default '{}'::jsonb,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

-- qual root cada loja usa (vazio = Padrão)
alter table public.empresas add column if not exists root_id uuid references public.roots(id) on delete set null;

alter table public.roots enable row level security;

drop policy if exists roots_ver on public.roots;
create policy roots_ver on public.roots for select to authenticated
  using (
    public.meu_papel() = 'admin'
    or id = (select e.root_id from public.empresas e where e.id = public.minha_empresa())
  );

drop policy if exists roots_admin on public.roots;
create policy roots_admin on public.roots for all to authenticated
  using (public.meu_papel() = 'admin') with check (public.meu_papel() = 'admin');

grant select, insert, update, delete on public.roots to authenticated;

-- atualiza a data de alteração sozinho
create or replace function public.roots_tocar() returns trigger
language plpgsql as $$
begin
  new.atualizado_em := now();
  return new;
end $$;
drop trigger if exists roots_tocar on public.roots;
create trigger roots_tocar before update on public.roots
  for each row execute function public.roots_tocar();

select 'Tudo certo! Root personalizado instalado.' as resultado;
