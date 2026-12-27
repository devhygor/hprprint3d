-- HPR Print 3D: tabela de pedidos e regras de segurança.
-- Cole tudo no Supabase em: SQL Editor > New query > Run.
-- Se você já rodou uma versão anterior, rode esta de novo: ela só acrescenta o que falta.
-- Pode rodar de novo sem problema (não apaga pedidos existentes).

-- 1) Quem é da equipe (só esses e-mails conseguem ver e mudar pedidos)
create table if not exists public.equipe (
  email text primary key
);
alter table public.equipe enable row level security;
-- Sem políticas: ninguém lê ou altera essa lista pelo site. Edite só por aqui.

insert into public.equipe (email) values
  ('hygor.k92@gmail.com'),
  ('patriccya.sousa@gmail.com')
on conflict do nothing;

create or replace function public.eh_equipe()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.equipe
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- 2) Pedidos
create table if not exists public.pedidos (
  id            text primary key,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  origem        text not null default 'site' check (origem in ('site', 'manual')),
  status        text not null default 'novo'
                check (status in ('novo','orcamento','aprovado','imprimindo','pronto','enviado','entregue','cancelado')),
  cliente       text,
  telefone      text,
  cidade        text,
  peca          text,
  peca_id       text,
  quantidade    integer not null default 1 check (quantidade between 1 and 10000),
  cor           text,
  prazo         text,
  entrega       date,
  detalhes      text,
  valor         numeric(10,2),
  sinal         numeric(10,2),
  notas         text,
  mensagem      text,
  historico     jsonb not null default '[]'::jsonb
);
alter table public.pedidos add column if not exists email       text;
alter table public.pedidos add column if not exists cliente_id  uuid references auth.users(id) on delete set null;
alter table public.pedidos add column if not exists referencias jsonb not null default '[]'::jsonb;
alter table public.pedidos add column if not exists canal       text;
-- Envio: transportadora, código de rastreio e (opcional) link próprio de rastreio
alter table public.pedidos add column if not exists transportadora text;
alter table public.pedidos add column if not exists rastreio       text;
alter table public.pedidos add column if not exists link_rastreio  text;
-- Frete: valor separado do valor das peças, forma de envio e CEP de destino
alter table public.pedidos add column if not exists frete          numeric(10,2);
alter table public.pedidos add column if not exists envio          text;
alter table public.pedidos add column if not exists cep            text;
-- Pago: só a equipe marca
alter table public.pedidos add column if not exists pago           boolean not null default false;
-- Endereço completo (para gerar etiqueta) e etiqueta do Melhor Envio
alter table public.pedidos add column if not exists endereco    text;
alter table public.pedidos add column if not exists numero      text;
alter table public.pedidos add column if not exists complemento text;
alter table public.pedidos add column if not exists bairro      text;
alter table public.pedidos add column if not exists uf          text;
alter table public.pedidos add column if not exists documento   text;
alter table public.pedidos add column if not exists etiqueta    jsonb;
-- Carrinho: lista de itens do pedido. Cada item: { id, nome, qtd, cor, foto, preco, feito }
-- "feito" = quantas unidades daquele item já foram produzidas (progresso do pedido)
alter table public.pedidos add column if not exists itens          jsonb not null default '[]'::jsonb;
-- Dados do canal de fora (Mercado Livre); só a função "mercadolivre" preenche
alter table public.pedidos add column if not exists externo        jsonb;
-- Status "enviado" (postado): refaz a regra de status para bancos criados antes dele
alter table public.pedidos drop constraint if exists pedidos_status_check;
alter table public.pedidos add constraint pedidos_status_check
  check (status in ('novo','orcamento','aprovado','imprimindo','pronto','enviado','entregue','cancelado'));
alter table public.pedidos enable row level security;

drop policy if exists "site registra pedido" on public.pedidos;
drop policy if exists "equipe le pedidos" on public.pedidos;
drop policy if exists "equipe cria pedidos" on public.pedidos;
drop policy if exists "equipe altera pedidos" on public.pedidos;
drop policy if exists "equipe exclui pedidos" on public.pedidos;

-- O formulário do site só consegue CRIAR um pedido novo, com campos limitados.
-- Não consegue ler, alterar nem apagar nada.
drop function if exists public.pedido_do_site_valido(public.pedidos);
drop policy if exists "cliente registra pedido" on public.pedidos;

-- Visitante sem login
create policy "site registra pedido" on public.pedidos
  for insert to anon
  with check (
    origem = 'site'
    and status = 'novo'
    and id ~ '^HPR-[0-9]{4}-[A-Z0-9]{3,6}$'
    and valor is null and sinal is null and notas is null and peca_id is null and entrega is null
    and char_length(coalesce(cliente, ''))  <= 120
    and char_length(coalesce(telefone, '')) <= 30
    and char_length(coalesce(email, ''))    <= 200
    and char_length(coalesce(cidade, ''))   <= 160
    and char_length(coalesce(peca, ''))     <= 300
    and char_length(coalesce(cor, ''))      <= 120
    and char_length(coalesce(prazo, ''))    <= 160
    and char_length(coalesce(detalhes, '')) <= 2000
    and char_length(coalesce(mensagem, '')) <= 4000
    and jsonb_array_length(historico) <= 1
    and jsonb_typeof(referencias) = 'array' and jsonb_array_length(referencias) <= 3
    and char_length(coalesce(canal, '')) <= 40
    and (frete is null or (frete >= 0 and frete <= 5000))
    and char_length(coalesce(envio, '')) <= 160
    and char_length(coalesce(cep, ''))   <= 9
    and char_length(coalesce(endereco, ''))    <= 200
    and char_length(coalesce(numero, ''))      <= 20
    and char_length(coalesce(complemento, '')) <= 120
    and char_length(coalesce(bairro, ''))      <= 120
    and char_length(coalesce(uf, ''))          <= 2
    and documento is null and etiqueta is null and externo is null
    -- Envio (transportadora, rastreio, link de rastreio) só a equipe preenche
    and transportadora is null and rastreio is null and link_rastreio is null
    and jsonb_typeof(itens) = 'array' and jsonb_array_length(itens) <= 30
    and pago = false
    and cliente_id is null
  );

-- Cliente logado: o pedido fica ligado à conta dele
create policy "cliente registra pedido" on public.pedidos
  for insert to authenticated
  with check (
    origem = 'site'
    and status = 'novo'
    and id ~ '^HPR-[0-9]{4}-[A-Z0-9]{3,6}$'
    and valor is null and sinal is null and notas is null and peca_id is null and entrega is null
    and char_length(coalesce(cliente, ''))  <= 120
    and char_length(coalesce(telefone, '')) <= 30
    and char_length(coalesce(email, ''))    <= 200
    and char_length(coalesce(cidade, ''))   <= 160
    and char_length(coalesce(peca, ''))     <= 300
    and char_length(coalesce(cor, ''))      <= 120
    and char_length(coalesce(prazo, ''))    <= 160
    and char_length(coalesce(detalhes, '')) <= 2000
    and char_length(coalesce(mensagem, '')) <= 4000
    and jsonb_array_length(historico) <= 1
    and jsonb_typeof(referencias) = 'array' and jsonb_array_length(referencias) <= 3
    and char_length(coalesce(canal, '')) <= 40
    and (frete is null or (frete >= 0 and frete <= 5000))
    and char_length(coalesce(envio, '')) <= 160
    and char_length(coalesce(cep, ''))   <= 9
    and char_length(coalesce(endereco, ''))    <= 200
    and char_length(coalesce(numero, ''))      <= 20
    and char_length(coalesce(complemento, '')) <= 120
    and char_length(coalesce(bairro, ''))      <= 120
    and char_length(coalesce(uf, ''))          <= 2
    and documento is null and etiqueta is null and externo is null
    -- Envio (transportadora, rastreio, link de rastreio) só a equipe preenche
    and transportadora is null and rastreio is null and link_rastreio is null
    and jsonb_typeof(itens) = 'array' and jsonb_array_length(itens) <= 30
    and pago = false
    and cliente_id = auth.uid()
  );

-- A equipe (logada com e-mail e senha) faz tudo.
create policy "equipe le pedidos"     on public.pedidos for select to authenticated using (public.eh_equipe());
create policy "equipe cria pedidos"   on public.pedidos for insert to authenticated with check (public.eh_equipe());
create policy "equipe altera pedidos" on public.pedidos for update to authenticated using (public.eh_equipe()) with check (public.eh_equipe());
create policy "equipe exclui pedidos" on public.pedidos for delete to authenticated using (public.eh_equipe());

grant insert on public.pedidos to anon;
grant select, insert, update, delete on public.pedidos to authenticated;

-- 3) Peças: a vitrine (anon) só enxerga as colunas públicas das peças ativas.
--    Os custos ficam na coluna "interno", que só a equipe lê.
create table if not exists public.pecas (
  id            text primary key,
  nome          text not null,
  categoria     text,
  descricao     text,
  foto          text,
  preco         numeric(10,2),
  ativo         boolean not null default true,
  ordem         integer not null default 0,
  interno       jsonb not null default '{}'::jsonb,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
alter table public.pecas add column if not exists cores           jsonb not null default '[]'::jsonb;
alter table public.pecas add column if not exists caracteristicas jsonb not null default '{}'::jsonb;
-- Galeria: lista de links das fotos (a primeira é a capa, repetida na coluna foto)
alter table public.pecas add column if not exists fotos           jsonb not null default '[]'::jsonb;
update public.pecas set fotos = jsonb_build_array(foto) where foto is not null and foto <> '' and fotos = '[]'::jsonb;
alter table public.pecas enable row level security;

drop policy if exists "vitrine le pecas ativas" on public.pecas;
drop policy if exists "equipe gerencia pecas" on public.pecas;
create policy "vitrine le pecas ativas" on public.pecas for select to anon using (ativo);
create policy "equipe gerencia pecas" on public.pecas for all to authenticated using (public.eh_equipe()) with check (public.eh_equipe());

revoke all on public.pecas from anon;
grant select (id, nome, categoria, descricao, foto, preco, ativo, ordem, cores, caracteristicas, fotos) on public.pecas to anon;
grant select, insert, update, delete on public.pecas to authenticated;

-- 4) Ajustes: "site" (WhatsApp, Instagram) é público; "config" (custos) só a equipe.
create table if not exists public.ajustes (
  chave         text primary key,
  valor         jsonb not null default '{}'::jsonb,
  atualizado_em timestamptz not null default now()
);
alter table public.ajustes enable row level security;

drop policy if exists "vitrine le dados da loja" on public.ajustes;
drop policy if exists "equipe gerencia ajustes" on public.ajustes;
create policy "vitrine le dados da loja" on public.ajustes for select to anon using (chave = 'site');
create policy "equipe gerencia ajustes" on public.ajustes for all to authenticated using (public.eh_equipe()) with check (public.eh_equipe());

revoke all on public.ajustes from anon;
grant select on public.ajustes to anon;
grant select, insert, update, delete on public.ajustes to authenticated;

insert into public.ajustes (chave, valor) values
  ('site', '{"nome":"HPR Print 3D","instagram":"https://www.instagram.com/hprprint3d/","whatsapp":"5561981600889","destaquesInstagram":[]}')
on conflict (chave) do nothing;

-- A oficina pergunta se quem entrou é da equipe
grant execute on function public.eh_equipe() to authenticated;

-- 5) Fotos das peças (armazenamento público para leitura, só a equipe envia)
insert into storage.buckets (id, name, public)
values ('fotos', 'fotos', true)
on conflict (id) do update set public = true;

drop policy if exists "equipe envia fotos" on storage.objects;
drop policy if exists "equipe altera fotos" on storage.objects;
drop policy if exists "equipe apaga fotos" on storage.objects;
create policy "equipe envia fotos" on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos' and public.eh_equipe());
create policy "equipe altera fotos" on storage.objects for update to authenticated
  using (bucket_id = 'fotos' and public.eh_equipe());
create policy "equipe apaga fotos" on storage.objects for delete to authenticated
  using (bucket_id = 'fotos' and public.eh_equipe());

-- 6) Área do cliente: cada cliente vê só os próprios pedidos, sem anotações internas.
--    Vale para pedidos feitos logado ou com o mesmo e-mail (se o e-mail da conta foi confirmado).
create or replace function public.meu_email_confirmado()
returns text
language sql stable security definer
set search_path = ''
as $$
  select lower(email) from auth.users
  where id = auth.uid() and email_confirmed_at is not null;
$$;

-- Versão 2 (com rastreio e frete). A área do cliente usa esta; a meus_pedidos antiga fica de reserva.
create or replace function public.meus_pedidos_v2()
returns table (
  id text, criado_em timestamptz, atualizado_em timestamptz, status text, peca text, quantidade integer,
  cor text, prazo text, entrega date, valor numeric, sinal numeric, historico jsonb, qtd_referencias integer,
  transportadora text, rastreio text, link_rastreio text, frete numeric, envio text
)
language sql stable security definer
set search_path = ''
as $$
  select p.id, p.criado_em, p.atualizado_em, p.status, p.peca, p.quantidade, p.cor, p.prazo, p.entrega,
         p.valor, p.sinal, p.historico, jsonb_array_length(p.referencias),
         p.transportadora, p.rastreio, p.link_rastreio, p.frete, p.envio
  from public.pedidos p
  where auth.uid() is not null
    and (p.cliente_id = auth.uid()
         -- Pedido ligado só pelo e-mail digitado aparece depois que a equipe revisa (sai de 'novo'):
         -- assim ninguém planta pedido falso na conta de outra pessoa
         or (p.status <> 'novo' and p.email is not null and lower(p.email) = public.meu_email_confirmado()))
  order by p.criado_em desc
  limit 100;
$$;
revoke all on function public.meus_pedidos_v2() from public, anon;
grant execute on function public.meus_pedidos_v2() to authenticated;

-- Versão 3 (com rastreio, frete e pago). A área do cliente usa esta; as anteriores ficam de reserva.
create or replace function public.meus_pedidos_v3()
returns table (
  id text, criado_em timestamptz, atualizado_em timestamptz, status text, peca text, quantidade integer,
  cor text, prazo text, entrega date, valor numeric, sinal numeric, historico jsonb, qtd_referencias integer,
  transportadora text, rastreio text, link_rastreio text, frete numeric, envio text, pago boolean
)
language sql stable security definer
set search_path = ''
as $$
  select p.id, p.criado_em, p.atualizado_em, p.status, p.peca, p.quantidade, p.cor, p.prazo, p.entrega,
         p.valor, p.sinal, p.historico, jsonb_array_length(p.referencias),
         p.transportadora, p.rastreio, p.link_rastreio, p.frete, p.envio, p.pago
  from public.pedidos p
  where auth.uid() is not null
    and (p.cliente_id = auth.uid()
         -- Pedido ligado só pelo e-mail digitado aparece depois que a equipe revisa (sai de 'novo'):
         -- assim ninguém planta pedido falso na conta de outra pessoa
         or (p.status <> 'novo' and p.email is not null and lower(p.email) = public.meu_email_confirmado()))
  order by p.criado_em desc
  limit 100;
$$;
revoke all on function public.meus_pedidos_v3() from public, anon;
grant execute on function public.meus_pedidos_v3() to authenticated;

-- Versão 4 (v3 + itens do carrinho com o progresso de produção). A área do cliente usa esta.
create or replace function public.meus_pedidos_v4()
returns table (
  id text, criado_em timestamptz, atualizado_em timestamptz, status text, peca text, quantidade integer,
  cor text, prazo text, entrega date, valor numeric, sinal numeric, historico jsonb, qtd_referencias integer,
  transportadora text, rastreio text, link_rastreio text, frete numeric, envio text, pago boolean, itens jsonb
)
language sql stable security definer
set search_path = ''
as $$
  select p.id, p.criado_em, p.atualizado_em, p.status, p.peca, p.quantidade, p.cor, p.prazo, p.entrega,
         p.valor, p.sinal, p.historico, jsonb_array_length(p.referencias),
         p.transportadora, p.rastreio, p.link_rastreio, p.frete, p.envio, p.pago, p.itens
  from public.pedidos p
  where auth.uid() is not null
    and (p.cliente_id = auth.uid()
         -- Pedido ligado só pelo e-mail digitado aparece depois que a equipe revisa (sai de 'novo'):
         -- assim ninguém planta pedido falso na conta de outra pessoa
         or (p.status <> 'novo' and p.email is not null and lower(p.email) = public.meu_email_confirmado()))
  order by p.criado_em desc
  limit 100;
$$;
revoke all on function public.meus_pedidos_v4() from public, anon;
grant execute on function public.meus_pedidos_v4() to authenticated;
revoke all on function public.meu_email_confirmado() from public, anon;
grant execute on function public.meu_email_confirmado() to authenticated;

-- 7) Imagens de referência que o cliente manda no pedido (privadas: só a equipe vê)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('referencias', 'referencias', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg','image/png','image/webp'];

drop policy if exists "site envia referencias" on storage.objects;
drop policy if exists "equipe ve referencias" on storage.objects;
drop policy if exists "equipe apaga referencias" on storage.objects;
create policy "site envia referencias" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'referencias' and (storage.foldername(name))[1] ~ '^HPR-[0-9]{4}-[A-Z0-9]{3,6}$');
create policy "equipe ve referencias" on storage.objects for select to authenticated
  using (bucket_id = 'referencias' and public.eh_equipe());
create policy "equipe apaga referencias" on storage.objects for delete to authenticated
  using (bucket_id = 'referencias' and public.eh_equipe());

-- 8) Financeiro: entradas (vendas) e saídas (gastos). Só a equipe vê e mexe.
create table if not exists public.lancamentos (
  id            uuid primary key default gen_random_uuid(),
  tipo          text not null check (tipo in ('entrada', 'saida')),
  data          date not null default current_date,
  descricao     text not null,
  categoria     text,
  cliente       text,
  quantidade    numeric(10,2) not null default 1,
  valor         numeric(12,2) not null default 0,   -- valor total do lançamento
  pago          boolean not null default true,
  forma         text,
  pedido_id     text references public.pedidos(id) on delete set null,
  notas         text,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
alter table public.lancamentos add column if not exists frete numeric(10,2);
create index if not exists lancamentos_data_idx on public.lancamentos (data);
create unique index if not exists lancamentos_pedido_unico on public.lancamentos (pedido_id) where pedido_id is not null and tipo = 'entrada';
alter table public.lancamentos enable row level security;

drop policy if exists "equipe gerencia financeiro" on public.lancamentos;
create policy "equipe gerencia financeiro" on public.lancamentos for all to authenticated
  using (public.eh_equipe()) with check (public.eh_equipe());
revoke all on public.lancamentos from anon;
grant select, insert, update, delete on public.lancamentos to authenticated;

-- 9) Pedidos novos aparecem na hora na oficina (tempo real)
do $$
begin
  alter publication supabase_realtime add table public.pedidos;
exception when duplicate_object then null;
end $$;

-- 10) Mercado Livre (função "mercadolivre"): conta ligada, anúncios e pedidos que entram sozinhos
-- Quem grava aqui é só a função. O acesso à conta (tokens) não é lido por ninguém pelo site, nem pela equipe.
create table if not exists public.ml_conta (
  id             integer primary key default 1 check (id = 1), -- uma conta só
  usuario_id     bigint,
  apelido        text,
  access_token   text,
  refresh_token  text,
  expira_em      timestamptz,
  renovando_ate  timestamptz,  -- trava: o refresh_token só vale uma vez, então só um processo renova por vez
  conectado_em   timestamptz,
  sincronizado_em timestamptz, -- última busca completa de pedidos
  entrada        jsonb,        -- autorização em andamento: { estado, verificador, expira }
  erro           text          -- último problema, para mostrar na oficina
);
alter table public.ml_conta enable row level security;
revoke all on public.ml_conta from anon, authenticated;
insert into public.ml_conta (id) values (1) on conflict do nothing;

create table if not exists public.ml_anuncios (
  item_id       text primary key,   -- MLB123...
  peca_id       text references public.pecas(id) on delete set null,
  cor           text not null default '',
  titulo        text,
  preco         numeric(10,2),
  quantidade    integer,
  situacao      text,               -- active, paused, closed...
  categoria     text,
  link          text,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists ml_anuncios_peca_idx on public.ml_anuncios (peca_id);
alter table public.ml_anuncios enable row level security;
drop policy if exists "equipe ve anuncios do ml" on public.ml_anuncios;
create policy "equipe ve anuncios do ml" on public.ml_anuncios for select to authenticated using (public.eh_equipe());
revoke all on public.ml_anuncios from anon, authenticated;
grant select on public.ml_anuncios to authenticated;
grant select, insert, update, delete on public.ml_conta, public.ml_anuncios to service_role;

-- Pedido do Mercado Livre: id "ML-<número da venda>" e os dados de lá em "externo"
-- { vendas: [números], envio, link, taxas, custo_envio, postar_ate, problema }
-- (a coluna "externo" é criada lá em cima, junto com as outras de pedidos)
alter table public.pedidos drop constraint if exists pedidos_origem_check;
alter table public.pedidos add constraint pedidos_origem_check check (origem in ('site', 'manual', 'mercadolivre'));

-- 11) Impressora (Bambu Lab A1): fila de impressão e situação da impressora.
--     A oficina coloca na fila e libera; o programa impressora/agente.py, no computador perto da A1, imprime.
--     O programa entra com um usuário só dele, que enxerga a fila e mais nada (nem pedidos, nem clientes).
--     Vale pelo usuário, não pelo e-mail: assim ninguém ganha acesso se cadastrando na loja com esse endereço.
create table if not exists public.impressora_agentes (
  usuario uuid primary key references auth.users(id) on delete cascade
);
alter table public.impressora_agentes enable row level security;
-- Sem políticas: ninguém lê ou altera essa lista pelo site. Depois de criar o usuário no Supabase, rode uma vez:
--   insert into public.impressora_agentes select id from auth.users where email = 'impressora@hprprint3d.hygor.com.br';

create or replace function public.eh_agente_impressora()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.impressora_agentes where usuario = auth.uid());
$$;
revoke all on function public.eh_agente_impressora() from public, anon;
grant execute on function public.eh_agente_impressora() to authenticated;

create table if not exists public.impressoes (
  id            uuid primary key default gen_random_uuid(),
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  -- nova (falta fatiar) > fatiando > pronta, e daí depende do modo escolhido na oficina:
  --   com o Bambu Handy: abrir (o programa abre no Bambu Studio e volta para pronta) > concluida
  --   direto pelo site:  liberada (alguém confirmou a mesa vazia) > enviando > imprimindo > concluida
  status        text not null default 'nova'
                check (status in ('nova','fatiando','pronta','abrir','liberada','enviando','imprimindo','cancelando','concluida','falhou','cancelada')),
  nome          text not null check (char_length(nome) between 1 and 160),
  pedido_id     text references public.pedidos(id) on delete set null,
  item          integer,                          -- posição do item dentro do pedido
  peca_id       text,
  peca_nome     text,
  cor           text,
  quantidade    integer not null default 1 check (quantidade between 1 and 999), -- peças que saem nesta impressão
  arquivo       text not null,                    -- arquivo enviado (armazenamento "impressao")
  fatiado       text,                             -- arquivo pronto para a A1 (o mesmo, se já veio fatiado)
  info          jsonb not null default '{}'::jsonb, -- mesas, tempo, gramas e filamentos
  mesa          integer not null default 1 check (mesa between 1 and 99),
  mapa          jsonb not null default '{}'::jsonb, -- filamento do arquivo -> lugar na impressora
  progresso     integer not null default 0 check (progresso between 0 and 100),
  restante_min  integer,
  mensagem      text,
  liberada_em   timestamptz,
  terminada_em  timestamptz,
  resolvida     boolean not null default false    -- a equipe já conferiu o resultado
);
create index if not exists impressoes_status_idx on public.impressoes (status, criado_em);
alter table public.impressoes enable row level security;

-- A hora da liberação é a do banco: o programa não imprime liberação antiga, porque a mesa pode ter mudado
create or replace function public.impressoes_carimbo()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.atualizado_em := now();
  if new.status = 'liberada' and (tg_op = 'INSERT' or old.status is distinct from 'liberada') then new.liberada_em := now(); end if;
  if new.status in ('concluida','falhou','cancelada') and (tg_op = 'INSERT' or old.status is distinct from new.status) then new.terminada_em := now(); end if;
  return new;
end;
$$;
drop trigger if exists impressoes_carimbo on public.impressoes;
create trigger impressoes_carimbo before insert or update on public.impressoes for each row execute function public.impressoes_carimbo();

-- O programa só muda o andamento, e só na ordem certa: não mexe em pedido, quantidade, arquivo enviado nem no que a equipe conferiu
create or replace function public.impressoes_limite_agente()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  livres text[] := array['status','mensagem','progresso','restante_min','atualizado_em','liberada_em','terminada_em'];
begin
  if not public.eh_agente_impressora() or public.eh_equipe() then return new; end if;
  if old.status = 'fatiando' then livres := livres || array['fatiado','info','mesa']; end if;
  if (to_jsonb(new) - livres) is distinct from (to_jsonb(old) - livres)
     or new.liberada_em is distinct from old.liberada_em or new.terminada_em is distinct from old.terminada_em then
    raise exception 'o programa da impressora só pode mudar o andamento';
  end if;
  if not (case old.status
    when 'nova'       then new.status in ('fatiando')
    when 'fatiando'   then new.status in ('nova','pronta','falhou')
    when 'abrir'      then new.status in ('pronta')
    when 'liberada'   then new.status in ('pronta','enviando')
    when 'enviando'   then new.status in ('enviando','imprimindo','concluida','falhou','cancelada')
    when 'imprimindo' then new.status in ('imprimindo','concluida','falhou','cancelada')
    when 'cancelando' then new.status in ('falhou','cancelada')
    else false end) then
    raise exception 'o programa da impressora não pode passar de % para %', old.status, new.status;
  end if;
  return new;
end;
$$;
-- O nome vem antes de "impressoes_carimbo" na ordem alfabética, que é a ordem em que o banco roda os dois
drop trigger if exists impressoes_agente on public.impressoes;
create trigger impressoes_agente before update on public.impressoes for each row execute function public.impressoes_limite_agente();

drop policy if exists "equipe gerencia impressoes" on public.impressoes;
drop policy if exists "agente le impressoes" on public.impressoes;
drop policy if exists "agente atualiza impressoes" on public.impressoes;
create policy "equipe gerencia impressoes" on public.impressoes for all to authenticated
  using (public.eh_equipe()) with check (public.eh_equipe());
create policy "agente le impressoes" on public.impressoes for select to authenticated using (public.eh_agente_impressora());
-- O programa acompanha a impressão, mas nunca libera uma: isso só a equipe faz
create policy "agente atualiza impressoes" on public.impressoes for update to authenticated
  using (public.eh_agente_impressora()) with check (public.eh_agente_impressora() and status not in ('abrir','liberada','cancelando'));
revoke all on public.impressoes from anon;
grant select, insert, update, delete on public.impressoes to authenticated;

-- Situação da impressora, atualizada pelo programa a cada poucos segundos
create table if not exists public.impressoras (
  id       text primary key,
  situacao jsonb not null default '{}'::jsonb,
  visto_em timestamptz not null default now()
);
alter table public.impressoras enable row level security;
create or replace function public.impressoras_carimbo()
returns trigger
language plpgsql
set search_path = ''
as $$ begin new.visto_em := now(); return new; end; $$;
drop trigger if exists impressoras_carimbo on public.impressoras;
create trigger impressoras_carimbo before insert or update on public.impressoras for each row execute function public.impressoras_carimbo();
drop policy if exists "equipe ve impressora" on public.impressoras;
drop policy if exists "agente atualiza impressora" on public.impressoras;
create policy "equipe ve impressora" on public.impressoras for select to authenticated using (public.eh_equipe());
create policy "agente atualiza impressora" on public.impressoras for all to authenticated
  using (public.eh_agente_impressora()) with check (public.eh_agente_impressora());
revoke all on public.impressoras from anon;
grant select, insert, update on public.impressoras to authenticated;

-- Arquivos de impressão (privados). 50 MB é o limite do plano gratuito.
insert into storage.buckets (id, name, public, file_size_limit)
values ('impressao', 'impressao', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;
drop policy if exists "equipe gerencia arquivos de impressao" on storage.objects;
drop policy if exists "agente baixa arquivos de impressao" on storage.objects;
drop policy if exists "agente guarda fatiado" on storage.objects;
create policy "equipe gerencia arquivos de impressao" on storage.objects for all to authenticated
  using (bucket_id = 'impressao' and public.eh_equipe()) with check (bucket_id = 'impressao' and public.eh_equipe());
create policy "agente baixa arquivos de impressao" on storage.objects for select to authenticated
  using (bucket_id = 'impressao' and public.eh_agente_impressora());
create policy "agente guarda fatiado" on storage.objects for insert to authenticated
  with check (bucket_id = 'impressao' and (storage.foldername(name))[1] = 'fatiado' and public.eh_agente_impressora());

do $$
begin
  alter publication supabase_realtime add table public.impressoes;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.impressoras;
exception when duplicate_object then null;
end $$;

-- 12) Prazo de produção na loja: quantos dias úteis até o carrinho ficar pronto, contando a fila de hoje.
--     O visitante manda só as peças e recebe só os dias. Horas e fila aparecem apenas para a equipe.
--     Liga quando a oficina preenche "Horas de impressão por dia" em Frete e caixas (ajuste "site", chave "producao").
create or replace function public.numero_positivo(t text)
returns numeric
language sql immutable
set search_path = ''
as $$
  select case when replace(t, ',', '.') ~ '^\s*[0-9]{1,7}(\.[0-9]{1,10})?\s*$' then replace(t, ',', '.')::numeric else 0 end;
$$;

create or replace function public.prazo_producao(itens jsonb)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  cfg        jsonb;
  horas_dia  numeric;
  folga      integer;
  media      numeric;  -- tempo de uma peça sem tempo cadastrado que já está na fila: a média do catálogo
  fila       numeric;
  carrinho   numeric;
  sem_tempo  boolean;
  equipe     boolean := public.eh_equipe();
begin
  if jsonb_typeof(prazo_producao.itens) is distinct from 'array' or jsonb_array_length(prazo_producao.itens) > 30 then
    return jsonb_build_object('dias', null);
  end if;
  select a.valor -> 'producao' into cfg from public.ajustes a where a.chave = 'site';
  horas_dia := least(24, public.numero_positivo(cfg ->> 'horasDia'));
  folga := least(60, floor(public.numero_positivo(cfg ->> 'folgaDias')))::integer;
  if horas_dia <= 0 and not equipe then return jsonb_build_object('dias', null); end if;

  with tempos as (
    select p.id, p.ativo, (public.numero_positivo(p.interno ->> 'horas') + public.numero_positivo(p.interno ->> 'minutos') / 60)
           / greatest(1, public.numero_positivo(p.interno ->> 'pecasPorImpressao')) as h
    from public.pecas p
  ), medio as (
    select coalesce(avg(t.h), 3) as h from tempos t where t.h > 0
  ), faltam as (
    -- Pedidos aprovados: o que ainda não foi feito de cada item
    select i ->> 'id' as id, greatest(0, public.numero_positivo(i ->> 'qtd') - public.numero_positivo(i ->> 'feito')) as n,
           jsonb_typeof(i -> 'medida') = 'object' as medida
    from public.pedidos o
    cross join lateral jsonb_array_elements(case when jsonb_typeof(o.itens) = 'array' then o.itens else '[]'::jsonb end) i
    where o.status in ('aprovado', 'imprimindo')
    union all
    -- Pedido antigo ou registrado à mão, sem a lista de itens
    select o.peca_id, o.quantidade, false
    from public.pedidos o
    where o.status in ('aprovado', 'imprimindo') and o.itens = '[]'::jsonb
  )
  select m.h, coalesce((select sum(f.n * case when t.h > 0 and not coalesce(f.medida, false) then t.h else m.h end)
                        from faltam f left join tempos t on t.id = f.id), 0)
    into media, fila
  from medio m;

  -- Carrinho: sem tempo cadastrado (ou peça fora da vitrine) não dá para prometer prazo
  select coalesce(sum(least(99, greatest(1, public.numero_positivo(i ->> 'qtd'))) * x.h), 0), coalesce(bool_or(x.h is null), false)
    into carrinho, sem_tempo
  from jsonb_array_elements(prazo_producao.itens) i
  left join lateral (
    select nullif((public.numero_positivo(p.interno ->> 'horas') + public.numero_positivo(p.interno ->> 'minutos') / 60)
           / greatest(1, public.numero_positivo(p.interno ->> 'pecasPorImpressao')), 0) as h
    from public.pecas p where p.id = i ->> 'id' and p.ativo
  ) x on true;

  return jsonb_build_object('dias', case when sem_tempo or horas_dia <= 0 then null
      else greatest(1, ceil((fila + carrinho) / horas_dia)::integer + folga) end)
    || case when equipe then jsonb_build_object('horas_fila', round(fila, 1), 'media', round(media, 1)) else '{}'::jsonb end;
end;
$$;
revoke all on function public.prazo_producao(jsonb) from public;
grant execute on function public.prazo_producao(jsonb) to anon, authenticated;
