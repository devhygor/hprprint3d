// Função "mercadolivre": liga a conta de vendedor da loja à Oficina.
//   - Mercado Livre -> aqui (GET): volta da autorização, com ?code=...&state=...
//   - Mercado Livre -> aqui (POST com "topic"): aviso de venda ou envio. O aviso só diz o que mudou;
//     os dados são sempre buscados na API, então um aviso falso não cria pedido.
//   - Oficina -> aqui (POST com "acao"): só a equipe.
//     Ações: situacao | conectar | sincronizar | sugerir | atributos | custos | publicar | mudar | vincular
// Desligue "Verify JWT" nesta função: o Mercado Livre chama sem login. A equipe é conferida aqui dentro.
// Segredos (Supabase > Edge Functions > Secrets):
//   ML_CLIENT_ID      número do aplicativo criado em developers.mercadolivre.com.br/devcenter
//   ML_CLIENT_SECRET  chave secreta do aplicativo
//   SITE_URL          endereço do site (opcional)
import { createClient } from "jsr:@supabase/supabase-js@2";

const API = "https://api.mercadolibre.com";
const SITE = (Deno.env.get("SITE_URL") || "https://hprprint3d.hygor.com.br").replace(/\/+$/, "");
const RETORNO = `${Deno.env.get("SUPABASE_URL")}/functions/v1/mercadolivre`; // tem que ser igual ao cadastrado no aplicativo
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const resposta = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...CORS, "Content-Type": "application/json" } });

class Falha extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const esperar = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const agora = () => new Date().toISOString();
const dinheiro = (v: unknown) => Math.round((Number(v) || 0) * 100) / 100;
const texto = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const limite = (v: unknown, min: number, max: number, padrao: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : padrao;
};
// deno-lint-ignore no-explicit-any
type Obj = Record<string, any>;
// Resposta do banco: erro vira exceção, para nada falhar calado
async function banco<T>(consulta: PromiseLike<{ data: T; error: { message: string; code?: string } | null }>) {
  const { data, error } = await consulta;
  if (error) throw Object.assign(new Error("banco: " + error.message), { code: error.code });
  return data;
}

// ---------- Conta e acesso ----------
const lerConta = async () => {
  const c = await banco(admin.from("ml_conta").select("*").eq("id", 1).maybeSingle()) as Obj | null;
  if (!c) throw new Falha(503, "O banco ainda não tem as tabelas do Mercado Livre. Rode o docs/supabase.sql atualizado no Supabase.");
  return c;
};
const mudarConta = (campos: Obj) => banco(admin.from("ml_conta").update(campos).eq("id", 1));
const configurado = () => !!(Deno.env.get("ML_CLIENT_ID") && Deno.env.get("ML_CLIENT_SECRET"));

async function pedirToken(campos: Record<string, string>) {
  const r = await fetch(`${API}/oauth/token`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: Deno.env.get("ML_CLIENT_ID")!, client_secret: Deno.env.get("ML_CLIENT_SECRET")!, ...campos }),
  });
  const d = await r.json().catch(() => null) as Obj | null;
  if (!r.ok || !d?.access_token) throw Object.assign(new Falha(502, `O Mercado Livre não liberou o acesso (${d?.message || d?.error || r.status}).`), { motivo: d?.error });
  return {
    access_token: d.access_token as string,
    refresh_token: d.refresh_token as string,
    expira_em: new Date(Date.now() + (Number(d.expires_in) || 10800) * 1000).toISOString(),
    usuario_id: Number(d.user_id),
  };
}

const RECONECTAR = "A ligação com o Mercado Livre caiu. Toque em Conectar em Canais de venda para autorizar de novo.";
// Devolve um acesso válido. `recusado` é um token que a API acabou de recusar.
// O refresh_token vale uma vez só: a trava no banco deixa um único processo renovar, e os outros esperam o novo.
async function acesso(recusado = ""): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const c = await lerConta();
    if (!c.refresh_token) throw new Falha(409, c.erro || "O Mercado Livre ainda não está conectado.");
    if (c.access_token !== recusado && new Date(c.expira_em).getTime() > Date.now() + 5 * 60000) return c.access_token;
    const trava = await banco(admin.from("ml_conta").update({ renovando_ate: new Date(Date.now() + 30000).toISOString() })
      .eq("id", 1).eq("refresh_token", c.refresh_token).or(`renovando_ate.is.null,renovando_ate.lt.${agora()}`).select("id")) as Obj[];
    if (!trava.length) { await esperar(500); continue; }
    try {
      const { access_token, refresh_token, expira_em } = await pedirToken({ grant_type: "refresh_token", refresh_token: c.refresh_token });
      await mudarConta({ access_token, refresh_token, expira_em, renovando_ate: null, erro: null });
      return access_token;
    } catch (e) {
      if ((e as Obj).motivo === "invalid_grant") {
        await mudarConta({ access_token: null, refresh_token: null, renovando_ate: null, erro: RECONECTAR });
        throw new Falha(409, RECONECTAR);
      }
      await mudarConta({ renovando_ate: null });
      throw e;
    }
  }
  throw new Falha(503, "O acesso ao Mercado Livre está sendo renovado. Tente de novo em instantes.");
}

function mensagemErro(status: number, d: Obj | null) {
  const causas = (Array.isArray(d?.cause) ? d!.cause : []).filter((c: Obj) => c?.type !== "warning").map((c: Obj) => c?.message || c?.code).filter(Boolean);
  return causas.length ? causas.join(" ") : d?.message || d?.error || `erro ${status}`;
}
// Fala com a API. 404 devolve null quando `podeFaltar`.
async function ml(metodo: string, caminho: string, corpo?: unknown, opcoes: { podeFaltar?: boolean } = {}): Promise<any> {
  let token = await acesso();
  for (let i = 0; ; i++) {
    let r: Response;
    try {
      r = await fetch(API + caminho, {
        method: metodo,
        headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${token}`,
          ...(/^\/(orders|shipments)\//.test(caminho) ? { "x-format-new": "true" } : {}) },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
      });
    } catch {
      throw new Falha(502, "Não consegui falar com o Mercado Livre. Tente de novo em instantes.");
    }
    const d = await r.json().catch(() => null);
    if (r.ok) return d;
    if (r.status === 401 && i === 0) { token = await acesso(token); continue; }
    if (r.status === 429 && i < 3) { await esperar(800 * 2 ** i + Math.random() * 400); continue; }
    if (r.status === 404 && opcoes.podeFaltar) return null;
    throw new Falha(r.status === 429 ? 503 : 422, `O Mercado Livre recusou: ${mensagemErro(r.status, d)}`);
  }
}

// ---------- Autorização ----------
const base64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const sorteio = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

async function conectar() {
  if (!configurado()) throw new Falha(503, "Faltam os segredos ML_CLIENT_ID e ML_CLIENT_SECRET no Supabase.");
  await lerConta();
  const estado = sorteio(), verificador = sorteio();
  await mudarConta({ entrada: { estado, verificador, expira: Date.now() + 15 * 60000 } });
  const desafio = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verificador))));
  const q = new URLSearchParams({
    response_type: "code", client_id: Deno.env.get("ML_CLIENT_ID")!, redirect_uri: RETORNO,
    state: estado, code_challenge: desafio, code_challenge_method: "S256",
  });
  return { url: `https://auth.mercadolivre.com.br/authorization?${q}` };
}

async function voltaDaAutorizacao(url: URL) {
  const voltar = (ml: string) => new Response(null, { status: 302, headers: { Location: `${SITE}/admin.html?ml=${ml}` } });
  try {
    const c = await lerConta();
    const entrada = c.entrada as Obj | null;
    const estado = url.searchParams.get("state") || "";
    // O "state" prova que quem começou a autorização foi alguém da equipe, há menos de 15 minutos
    if (!entrada?.estado || entrada.estado !== estado || Number(entrada.expira) < Date.now()) return voltar("expirou");
    await mudarConta({ entrada: null });
    const code = url.searchParams.get("code");
    if (!code) return voltar("recusado");
    const t = await pedirToken({ grant_type: "authorization_code", code, redirect_uri: RETORNO, code_verifier: entrada.verificador });
    const mesma = Number(c.usuario_id) === t.usuario_id;
    await mudarConta({ ...t, renovando_ate: null, erro: null, apelido: mesma ? c.apelido : null, conectado_em: mesma ? c.conectado_em : agora(), sincronizado_em: mesma ? c.sincronizado_em : null });
    const eu = await ml("GET", "/users/me").catch(() => null);
    if (eu?.nickname) await mudarConta({ apelido: eu.nickname });
    return voltar("ok");
  } catch (e) {
    console.error("autorização:", (e as Error).message);
    return voltar("erro");
  }
}

// ---------- Vendas viram pedidos ----------
const ETAPAS = ["novo", "orcamento", "aprovado", "imprimindo", "pronto", "enviado", "entregue"];
const PAGAS = ["paid", "partially_refunded"];
const CANCELADAS = ["cancelled", "invalid"];
const FUSO = { timeZone: "America/Sao_Paulo" };
const diaLocal = (d: unknown) => (d ? new Date(String(d)).toLocaleDateString("en-CA", FUSO) : null);
// Texto igual para objetos iguais, sem depender da ordem das chaves (o banco guarda jsonb em outra ordem)
const assinatura = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(assinatura)}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().filter((k) => (v as Obj)[k] != null).map((k) => k + ":" + assinatura((v as Obj)[k]))}}`
  : JSON.stringify(v ?? null);

async function itensDaVenda(vendas: Obj[]) {
  const linhas = vendas.flatMap((v) => v.order_items || []) as Obj[];
  const ids = [...new Set(linhas.map((l) => l.item?.id).filter(Boolean))];
  const anuncios = ids.length ? await banco(admin.from("ml_anuncios").select("item_id, peca_id, cor").in("item_id", ids)) as Obj[] : [];
  const pecas = await banco(admin.from("pecas").select("id, nome, foto")) as Obj[];
  return linhas.map((l) => {
    const anuncio = anuncios.find((a) => a.item_id === l.item?.id);
    const sku = l.item?.seller_sku || l.item?.seller_custom_field;
    const titulo = texto(l.item?.title, 120) || "Peça do Mercado Livre";
    const peca = pecas.find((p) => p.id === anuncio?.peca_id) || pecas.find((p) => p.id === sku) ||
      pecas.find((p) => String(p.nome).trim().toLowerCase() === titulo.toLowerCase());
    const variacao = (l.item?.variation_attributes || []) as Obj[];
    return {
      id: peca?.id || null, nome: texto(peca?.nome || titulo, 120), qtd: limite(l.quantity, 1, 999, 1),
      cor: texto(variacao.map((a) => a.value_name).filter(Boolean).join(", ") || anuncio?.cor, 120),
      foto: peca?.foto || "", preco: dinheiro(l.unit_price) || null, feito: 0,
    };
  });
}
const resumir = (itens: Obj[]) => ({
  peca: itens.map((i) => i.nome + (i.qtd > 1 ? ` × ${i.qtd}` : "")).join(" + ").slice(0, 300),
  peca_id: itens.length === 1 ? itens[0].id : null,
  quantidade: itens.reduce((s, i) => s + i.qtd, 0),
  cor: [...new Set(itens.map((i) => i.cor).filter(Boolean))].join(", ").slice(0, 120) || null,
});

function enderecoDo(envio: Obj | null) {
  const d = envio?.destination, a = d?.shipping_address || envio?.receiver_address;
  if (!a) return {};
  const cidade = a.city?.name || "", uf = String(a.state?.id || "").replace(/^BR-/, "").slice(0, 2);
  const bairro = a.neighborhood?.name || "";
  return {
    cep: String(a.zip_code || "").replace(/\D/g, "").replace(/^(\d{5})(\d{3})$/, "$1-$2").slice(0, 9) || null,
    endereco: texto(a.street_name || a.address_line, 200) || null, numero: texto(a.street_number, 20) || null,
    complemento: texto(a.comment, 120) || null, bairro: texto(bairro, 120) || null, uf: uf || null,
    cidade: [bairro, [cidade, uf].filter(Boolean).join("/")].filter(Boolean).join(", ").slice(0, 160) || null,
  };
}

// Traz uma venda (e as outras do mesmo carrinho) para a tabela de pedidos. Pode rodar várias vezes para a mesma venda.
async function trazerVenda(id: string, conta: Obj): Promise<"novo" | "mudou" | "igual" | "fora"> {
  const primeira = await ml("GET", `/orders/${id}`, undefined, { podeFaltar: true });
  if (!primeira || Number(primeira.seller?.id) !== Number(conta.usuario_id)) return "fora";
  let vendas: Obj[] = [primeira];
  if (primeira.pack_id) {
    const pacote = await ml("GET", `/packs/${primeira.pack_id}`, undefined, { podeFaltar: true });
    const outras = ((pacote?.orders || []) as Obj[]).map((o) => String(o.id)).filter((x) => x !== String(primeira.id));
    vendas = [primeira, ...(await Promise.all(outras.map((x) => ml("GET", `/orders/${x}`))))].sort((a, b) => Number(a.id) - Number(b.id));
  }
  const numero = String(primeira.pack_id || primeira.id);
  const pedidoId = `ML-${numero}`;
  const pagas = vendas.filter((v) => PAGAS.includes(v.status));
  const canceladas = vendas.filter((v) => CANCELADAS.includes(v.status));
  const tudoCancelado = canceladas.length === vendas.length;

  const envioId = vendas.map((v) => v.shipping?.id).find(Boolean);
  const [envio, prazos, custos] = envioId ? await Promise.all([
    ml("GET", `/shipments/${envioId}`, undefined, { podeFaltar: true }),
    ml("GET", `/shipments/${envioId}/lead_time`, undefined, { podeFaltar: true }),
    ml("GET", `/shipments/${envioId}/costs`, undefined, { podeFaltar: true }),
  ]) : [null, null, null];
  const etapaEnvio = envio?.status === "delivered" ? "entregue" : envio?.status === "shipped" ? "enviado" : null;
  const postarAte = prazos?.estimated_handling_limit?.date || envio?.lead_time?.estimated_handling_limit?.date;
  const problema = vendas.some((v) => (v.tags || []).includes("fraud_risk_detected")) ? "O Mercado Livre suspeita de fraude nesta venda. Não envie antes de conferir lá."
    : envio?.status === "not_delivered" ? "A entrega falhou e o pacote deve voltar. Confira no Mercado Livre."
    : canceladas.length && !tudoCancelado ? `Parte da compra foi cancelada: ${canceladas.flatMap((v) => v.order_items || []).map((l: Obj) => l.item?.title).join(", ")}. Não produza essa parte.`
    : null;
  const externo: Obj = {
    canal: "mercadolivre", vendas: pagas.map((v) => String(v.id)), envio: envioId ? String(envioId) : null,
    link: `https://www.mercadolivre.com.br/vendas/${numero}/detalhe`,
    taxas: dinheiro(pagas.flatMap((v) => v.order_items || []).reduce((s: number, l: Obj) => s + (Number(l.sale_fee) || 0) * (Number(l.quantity) || 1), 0)),
    custo_envio: dinheiro((custos?.senders || []).reduce((s: number, x: Obj) => s + (Number(x.cost) || 0), 0)),
    problema,
  };
  const valor = dinheiro(pagas.reduce((s, v) => s + (v.order_items || []).reduce((t: number, l: Obj) => t + Number(l.unit_price) * Number(l.quantity), 0), 0));
  const rastreio = texto(envio?.tracking_number, 60) || null;

  for (let tentativa = 0; tentativa < 4; tentativa++) {
    const atual = await banco(admin.from("pedidos").select("*").eq("id", pedidoId).maybeSingle()) as Obj | null;
    if (!atual) {
      if (!pagas.length) return "fora"; // ainda não pagou, ou cancelou antes de virar pedido
      // Venda antiga que já tinha saído quando a conta foi ligada não precisa entrar
      if (etapaEnvio && new Date(primeira.date_created) < new Date(conta.conectado_em)) return "fora";
      const itens = await itensDaVenda(pagas);
      const status = etapaEnvio || "aprovado";
      const comprador = [primeira.buyer?.first_name, primeira.buyer?.last_name].filter(Boolean).join(" ") || primeira.buyer?.nickname;
      try {
        await banco(admin.from("pedidos").insert({
          id: pedidoId, origem: "mercadolivre", canal: "Mercado Livre", status, pago: true, valor, itens, ...resumir(itens),
          cliente: texto(envio?.destination?.receiver_name || comprador || "Cliente do Mercado Livre", 120),
          ...enderecoDo(envio), entrega: diaLocal(postarAte), envio: "Mercado Envios",
          rastreio, transportadora: rastreio ? "outra" : null, link_rastreio: rastreio ? externo.link : null,
          externo, criado_em: primeira.date_created, atualizado_em: agora(), historico: [{ status, em: agora() }],
        }));
      } catch (e) {
        if ((e as Obj).code === "23505") continue; // outro aviso da mesma venda chegou junto
        throw e;
      }
      await lancarVenda(pedidoId);
      return "novo";
    }

    // Já existe: só anda para a frente e nunca mexe no que a equipe fez (itens prontos, anotações, valores)
    const novo: Obj = {};
    const jaTinha: string[] = atual.externo?.vendas || [];
    const chegaram = pagas.filter((v) => !jaTinha.includes(String(v.id)));
    if (chegaram.length) {
      const itens = [...(atual.itens || []), ...(await itensDaVenda(chegaram))];
      Object.assign(novo, { itens, ...resumir(itens), valor });
    } else if (pagas.length && pagas.length < jaTinha.length) novo.valor = valor; // cancelaram uma parte
    if (tudoCancelado) {
      // Mantém o que já foi pago de taxa no registro e avisa se a peça já tinha saído
      Object.assign(externo, { vendas: jaTinha, taxas: atual.externo?.taxas, custo_envio: atual.externo?.custo_envio });
      if (["enviado", "entregue"].includes(atual.status)) externo.problema = "Venda cancelada ou devolvida depois do envio. Confira no Mercado Livre e ajuste o Financeiro.";
      else if (atual.status !== "cancelado") novo.status = "cancelado";
    } else if (etapaEnvio && atual.status !== "cancelado" && ETAPAS.indexOf(etapaEnvio) > ETAPAS.indexOf(atual.status)) novo.status = etapaEnvio;
    if (rastreio && atual.rastreio !== rastreio) Object.assign(novo, { rastreio, transportadora: "outra", link_rastreio: externo.link });
    if (postarAte && !atual.entrega) novo.entrega = diaLocal(postarAte);
    if (!atual.endereco) Object.assign(novo, Object.fromEntries(Object.entries(enderecoDo(envio)).filter(([k, v]) => v && !atual[k])));
    if (assinatura(externo) !== assinatura(atual.externo)) novo.externo = externo;
    if (novo.status) novo.historico = [...(atual.historico || []), { status: novo.status, em: agora() }];
    if (Object.keys(novo).length) {
      // Só grava se ninguém mexeu no pedido desde a leitura; se mexeu, lê de novo
      const gravou = await banco(admin.from("pedidos").update({ ...novo, atualizado_em: agora() }).eq("id", pedidoId).eq("atualizado_em", atual.atualizado_em).select("id")) as Obj[];
      if (!gravou.length) continue;
    }
    await lancarVenda(pedidoId);
    return Object.keys(novo).length ? "mudou" : "igual";
  }
  throw new Error(`pedido ${pedidoId} mudou várias vezes seguidas`);
}

// Pedido postado vira venda no Financeiro, com as taxas como gasto. Uma vez só: o banco não aceita duas entradas por pedido.
async function lancarVenda(id: string) {
  const p = await banco(admin.from("pedidos").select("status, valor, peca, cliente, quantidade, externo").eq("id", id).single()) as Obj;
  if (!["enviado", "entregue"].includes(p.status) || !(Number(p.valor) > 0)) return;
  const comum = { data: diaLocal(agora()), pago: true, pedido_id: id, notas: "Lançado automaticamente pelo Mercado Livre" };
  const linhas: Obj[] = [{ ...comum, tipo: "entrada", descricao: p.peca || id, cliente: p.cliente, quantidade: p.quantidade || 1, valor: p.valor, categoria: "Encomenda" }];
  const gasto = dinheiro(Number(p.externo?.taxas || 0) + Number(p.externo?.custo_envio || 0));
  if (gasto > 0) linhas.push({ ...comum, tipo: "saida", descricao: `Taxas e envio do Mercado Livre (${id})`, cliente: null, quantidade: 1, valor: gasto, categoria: "Taxas de venda" });
  try { await banco(admin.from("lancamentos").insert(linhas)); } catch (e) { if ((e as Obj).code !== "23505") throw e; }
}

const DIA = 86400000;
// Busca as vendas mexidas desde a última vez (com 2 dias de sobra). Cobre aviso perdido.
async function sincronizar() {
  const conta = await lerConta();
  const inicio = agora();
  const desde = new Date(Math.max(Date.now() - 30 * DIA, conta.sincronizado_em ? new Date(conta.sincronizado_em).getTime() - 2 * DIA : Date.now() - 15 * DIA));
  const grupos = new Map<string, string>(); // carrinho -> uma venda dele
  for (let offset = 0; offset < 500; offset += 50) {
    const r = await ml("GET", `/orders/search?${new URLSearchParams({
      seller: String(conta.usuario_id), "order.date_last_updated.from": desde.toISOString().replace("Z", "-00:00"), sort: "date_desc", limit: "50", offset: String(offset),
    })}`);
    for (const v of r?.results || []) if (!grupos.has(String(v.pack_id || v.id))) grupos.set(String(v.pack_id || v.id), String(v.id));
    if (offset + 50 >= Number(r?.paging?.total || 0)) break;
  }
  const conta_ = { novos: 0, mudaram: 0, falhas: 0 };
  const fila = [...grupos.values()];
  let ultimaFalha = "";
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let id = fila.shift(); id; id = fila.shift()) {
      try {
        const r = await trazerVenda(id, conta);
        if (r === "novo") conta_.novos++;
        if (r === "mudou") conta_.mudaram++;
      } catch (e) {
        conta_.falhas++;
        ultimaFalha = (e as Error).message;
        console.error("venda", id, ultimaFalha);
      }
    }
  }));
  // Com falha, a próxima busca começa do mesmo ponto
  await mudarConta(conta_.falhas ? { erro: `${conta_.falhas} venda(s) não entraram: ${ultimaFalha}` } : { sincronizado_em: inicio, erro: null });
  return conta_;
}

async function tratarAviso(aviso: Obj) {
  const conta = await lerConta();
  if (!conta.refresh_token || Number(aviso.user_id) !== Number(conta.usuario_id)) return;
  const venda = String(aviso.resource).match(/^\/orders\/(\d+)$/)?.[1];
  if (venda) { await trazerVenda(venda, conta); return; }
  const envio = String(aviso.resource).match(/^\/shipments\/(\d+)$/)?.[1];
  if (!envio) return;
  const pedidos = await banco(admin.from("pedidos").select("externo").eq("origem", "mercadolivre").eq("externo->>envio", envio)) as Obj[];
  for (const p of pedidos) if (p.externo?.vendas?.[0]) await trazerVenda(p.externo.vendas[0], conta);
}

// ---------- Anúncios ----------
const CATEGORIA = /^MLB\d+$/;
const TIPOS = ["gold_special", "gold_pro"]; // Clássico e Premium
const pacoteDe = (v: Obj = {}) => ({
  altura: Math.ceil(limite(v.altura, 1, 200, 12)), largura: Math.ceil(limite(v.largura, 1, 200, 16)),
  comprimento: Math.ceil(limite(v.comprimento, 1, 200, 20)), peso: Math.ceil(limite(v.peso, 1, 50000, 400)),
});

async function categoriasPara(nome: string) {
  const r = await ml("GET", `/sites/MLB/domain_discovery/search?${new URLSearchParams({ limit: "4", q: nome })}`, undefined, { podeFaltar: true });
  return ((Array.isArray(r) ? r : []) as Obj[]).map((c) => ({ id: c.category_id, nome: [c.domain_name, c.category_name].filter((x, i, l) => x && l.indexOf(x) === i).join(" > ") }));
}
// Só o que o Mercado Livre exige na categoria, mais a cor
async function atributosDa(categoria: string) {
  const r = await ml("GET", `/categories/${categoria}/attributes`) as Obj[];
  const usados = ["BRAND", "MODEL", "COLOR", "EMPTY_GTIN_REASON"];
  return r.filter((a) => {
    const t = a.tags || {};
    if (t.read_only || a.id === "GTIN" || a.id === "SELLER_SKU" || /^SELLER_PACKAGE_/.test(a.id)) return false;
    return t.required || t.new_required || t.catalog_required || usados.includes(a.id);
  }).map((a) => ({
    id: a.id, nome: a.name, tipo: a.value_type, obrigatorio: !!(a.tags?.required || a.tags?.new_required || a.tags?.catalog_required),
    unidade: a.default_unit || a.allowed_units?.[0]?.id || "", valores: (a.values || []).slice(0, 200).map((v: Obj) => ({ id: v.id, nome: v.name })),
  }));
}

// Comissão e envio desta conta para um preço. Uma parte que não responder volta como null, e a tela usa a tabela.
async function custos(corpo: Obj) {
  const conta = await lerConta();
  const preco = limite(corpo.preco, 1, 100000, 0);
  if (!preco) throw new Falha(400, "Informe o preço.");
  const tipo = TIPOS.includes(corpo.tipo) ? corpo.tipo : TIPOS[0];
  const categoria = CATEGORIA.test(corpo.categoria) ? corpo.categoria : (await categoriasPara(texto(corpo.nome, 120)))[0]?.id;
  const p = pacoteDe(corpo.pacote);
  const [taxa, envio] = await Promise.allSettled([
    categoria ? ml("GET", `/sites/MLB/listing_prices?${new URLSearchParams({ price: String(preco), listing_type_id: tipo, category_id: categoria })}`) : Promise.resolve(null),
    ml("GET", `/users/${conta.usuario_id}/shipping_preferences`, undefined, { podeFaltar: true }).catch(() => null).then((pref) => {
      const tipos = ((pref?.logistics || []) as Obj[]).find((l) => l.mode === "me2")?.types as Obj[] || [];
      return ml("GET", `/users/${conta.usuario_id}/shipping_options/free?${new URLSearchParams({
        dimensions: `${p.altura}x${p.largura}x${p.comprimento},${p.peso}`, item_price: String(preco), listing_type_id: tipo, mode: "me2", condition: "new",
        logistic_type: (tipos.find((t) => t.default) || tipos[0])?.type || "drop_off", verbose: "true",
      })}`);
    }),
  ]);
  const t = taxa.status === "fulfilled" ? (Array.isArray(taxa.value) ? taxa.value[0] : taxa.value) : null;
  const e = envio.status === "fulfilled" ? envio.value?.coverage?.all_country : null;
  return {
    categoria: categoria || null,
    comissao: Number.isFinite(t?.sale_fee_amount) ? dinheiro(t.sale_fee_amount) : null,
    envio: Number.isFinite(e?.list_cost) ? dinheiro(e.list_cost) : null,
  };
}

const guardarAnuncio = (item: Obj, extra: Obj = {}) => banco(admin.from("ml_anuncios").upsert({
  item_id: item.id, titulo: texto(item.title || item.family_name, 200), preco: item.price, quantidade: item.available_quantity,
  situacao: item.status, categoria: item.category_id, link: item.permalink || null, atualizado_em: agora(), ...extra,
}));

async function publicar(corpo: Obj) {
  const conta = await lerConta();
  const peca = await banco(admin.from("pecas").select("id, nome, foto, fotos").eq("id", texto(corpo.peca, 120)).maybeSingle()) as Obj | null;
  if (!peca) throw new Falha(404, "Peça não encontrada. Salve a peça antes de publicar.");
  const cor = texto(corpo.cor, 120);
  const titulo = texto(corpo.titulo, 60), descricao = texto(corpo.descricao, 5000);
  const preco = dinheiro(corpo.preco), quantidade = Math.round(limite(corpo.quantidade, 0, 9999, 0));
  const fotos = [...new Set([...(Array.isArray(peca.fotos) ? peca.fotos : []), peca.foto])].filter((u) => /^https:\/\//.test(u || "")).slice(0, 10);
  if (titulo.length < 5) throw new Falha(400, "Escreva um título para o anúncio.");
  if (!(preco > 0)) throw new Falha(400, "Informe o preço.");
  if (quantidade < 1) throw new Falha(400, "Informe quantas unidades podem ser vendidas.");
  if (!CATEGORIA.test(corpo.categoria)) throw new Falha(400, "Escolha a categoria.");
  if (!fotos.length) throw new Falha(400, "Esta peça não tem foto. Cadastre uma foto antes de publicar.");
  const abertos = await banco(admin.from("ml_anuncios").select("item_id").eq("peca_id", peca.id).eq("cor", cor).neq("situacao", "closed")) as Obj[];
  if (abertos.length) throw new Falha(409, `Já existe um anúncio desta peça${cor ? ` na cor ${cor}` : ""}.`);

  const p = pacoteDe(corpo.pacote);
  const dados = new Map<string, Obj>();
  for (const a of (Array.isArray(corpo.atributos) ? corpo.atributos : []).slice(0, 60)) {
    if (!/^[A-Z0-9_]{2,60}$/.test(a?.id || "") || (!a.value_id && !texto(a.value_name, 255))) continue;
    dados.set(a.id, a.value_id ? { id: a.id, value_id: String(a.value_id) } : { id: a.id, value_name: texto(a.value_name, 255) });
  }
  for (const [id, v] of Object.entries({
    SELLER_SKU: peca.id, SELLER_PACKAGE_HEIGHT: `${p.altura} cm`, SELLER_PACKAGE_WIDTH: `${p.largura} cm`,
    SELLER_PACKAGE_LENGTH: `${p.comprimento} cm`, SELLER_PACKAGE_WEIGHT: `${p.peso} g`,
  })) dados.set(id, { id, value_name: v });

  const prazo = Math.round(limite(corpo.prazo, 0, 45, 0));
  // Contas no modelo novo mandam family_name e o Mercado Livre monta o título; as outras mandam title
  const eu = await ml("GET", `/users/${conta.usuario_id}`);
  const nome = (eu?.tags || []).includes("user_product_seller") ? { family_name: titulo } : { title: titulo };
  const item = await ml("POST", "/items", {
    ...nome, category_id: corpo.categoria, price: preco, currency_id: "BRL", available_quantity: quantidade, buying_mode: "buy_it_now",
    condition: "new", listing_type_id: TIPOS.includes(corpo.tipo) ? corpo.tipo : TIPOS[0],
    pictures: fotos.map((source) => ({ source })), attributes: [...dados.values()],
    shipping: { mode: "me2", local_pick_up: false, free_shipping: false },
    ...(prazo ? { sale_terms: [{ id: "MANUFACTURING_TIME", value_name: `${prazo} dias` }] } : {}),
  });
  // O anúncio já está no ar: daqui para a frente, falha vira aviso, para ninguém publicar de novo sem querer
  const avisos: string[] = [];
  await guardarAnuncio(item, { peca_id: peca.id, cor }).catch(() => avisos.push(`O anúncio ${item.id} foi criado, mas não ficou ligado à peça. Use "Ligar anúncio que já existe".`));
  if (descricao) await ml("POST", `/items/${item.id}/description`, { plain_text: descricao }).catch(() => avisos.push("A descrição não entrou. Coloque pelo Mercado Livre."));
  return { item: item.id, link: item.permalink, situacao: item.status, avisos };
}

async function mudarAnuncio(corpo: Obj) {
  const id = texto(corpo.item, 30);
  const a = await banco(admin.from("ml_anuncios").select("item_id").eq("item_id", id).maybeSingle());
  if (!a) throw new Falha(404, "Anúncio não encontrado.");
  const novo: Obj = {};
  if (["active", "paused"].includes(corpo.situacao)) novo.status = corpo.situacao;
  if (corpo.preco !== undefined) novo.price = dinheiro(corpo.preco);
  if (corpo.quantidade !== undefined) novo.available_quantity = Math.round(limite(corpo.quantidade, 0, 9999, 0));
  if (novo.price !== undefined && !(novo.price > 0)) throw new Falha(400, "Informe o preço.");
  const item = Object.keys(novo).length ? await ml("PUT", `/items/${id}`, novo) : await ml("GET", `/items/${id}`);
  await guardarAnuncio(item);
  return { situacao: item.status, preco: item.price, quantidade: item.available_quantity };
}

async function vincular(corpo: Obj) {
  const conta = await lerConta();
  const n = String(corpo.anuncio || "").toUpperCase().match(/MLB-?(\d{6,})/)?.[1];
  if (!n) throw new Falha(400, "Cole o link do anúncio ou o código que começa com MLB.");
  const item = await ml("GET", `/items/MLB${n}`, undefined, { podeFaltar: true });
  if (!item) throw new Falha(404, "Não achei esse anúncio. Se o link for de catálogo, use o código que aparece na sua lista de anúncios.");
  if (Number(item.seller_id) !== Number(conta.usuario_id)) throw new Falha(403, "Esse anúncio é de outra conta.");
  const peca = await banco(admin.from("pecas").select("id").eq("id", texto(corpo.peca, 120)).maybeSingle()) as Obj | null;
  if (!peca) throw new Falha(404, "Peça não encontrada.");
  const cor = ((item.attributes || []) as Obj[]).find((a) => a.id === "COLOR")?.value_name;
  await guardarAnuncio(item, { peca_id: peca.id, cor: texto(corpo.cor || cor, 120) });
  return { item: item.id };
}

// ---------- Entrada ----------
async function daEquipe(req: Request) {
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data } = jwt ? await admin.auth.getUser(jwt) : { data: { user: null } };
  const email = data?.user?.email?.toLowerCase();
  if (!email) throw new Falha(401, "Entre na Oficina para usar o Mercado Livre.");
  // Compara o texto exato: com "ilike", um "_" no e-mail valeria por qualquer letra
  const equipe = await banco(admin.from("equipe").select("email")) as Obj[];
  if (!equipe.some((e) => String(e.email).toLowerCase() === email)) throw new Falha(403, "Só a equipe pode usar o Mercado Livre.");
}

async function agir(corpo: Obj) {
  switch (corpo.acao) {
    case "situacao": {
      if (!configurado()) return { configurado: false, conectado: false, retorno: RETORNO };
      const c = await lerConta();
      return { configurado: true, conectado: !!c.refresh_token, retorno: RETORNO, apelido: c.apelido, sincronizado_em: c.sincronizado_em, erro: c.erro };
    }
    case "conectar": return await conectar();
    case "sincronizar": return await sincronizar();
    case "sugerir": return { categorias: await categoriasPara(texto(corpo.nome, 120)) };
    case "atributos":
      if (!CATEGORIA.test(corpo.categoria)) throw new Falha(400, "Escolha a categoria.");
      return { atributos: await atributosDa(corpo.categoria) };
    case "custos": return await custos(corpo);
    case "publicar": return await publicar(corpo);
    case "mudar": return await mudarAnuncio(corpo);
    case "vincular": return await vincular(corpo);
  }
  throw new Falha(400, "ação desconhecida");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method === "GET") return await voltaDaAutorizacao(new URL(req.url));
  if (req.method !== "POST") return resposta(405, { erro: "use POST" });
  const corpo = await req.json().catch(() => null) as Obj | null;
  if (!corpo || typeof corpo !== "object") return resposta(400, { erro: "corpo inválido" });

  if (typeof corpo.topic === "string" && !corpo.acao) {
    // O Mercado Livre espera a resposta em 500 ms: responde já e trabalha depois
    const trabalho = tratarAviso(corpo).catch((e) => console.error("aviso", corpo.topic, corpo.resource, e.message));
    // deno-lint-ignore no-explicit-any
    (globalThis as any).EdgeRuntime?.waitUntil(trabalho);
    return resposta(200, { ok: true });
  }
  try {
    await daEquipe(req);
    return resposta(200, await agir(corpo));
  } catch (e) {
    if (e instanceof Falha) return resposta(e.status, { erro: e.message });
    console.error(corpo.acao, (e as Error).message);
    const semTabela = /ml_conta|ml_anuncios|externo/.test((e as Error).message);
    return resposta(500, { erro: semTabela ? "O banco está desatualizado. Rode o docs/supabase.sql de novo no Supabase." : "Erro inesperado: " + (e as Error).message });
  }
});
