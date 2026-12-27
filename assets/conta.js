// Área do cliente: entrar com Google ou e-mail/senha e acompanhar os próprios pedidos.
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const brl = (v) => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const cfg = window.HPR_SUPABASE || {};
  const db = window.supabase && cfg.url ? window.supabase.createClient(cfg.url, cfg.chave) : null;
  const AQUI = location.origin + location.pathname;

  const ETAPAS = [
    { id: "novo", nome: "Recebido", texto: "Recebemos seu pedido e vamos mandar o orçamento pelo WhatsApp." },
    { id: "orcamento", nome: "Orçamento", texto: "Mandamos o orçamento pelo WhatsApp. É só responder por lá." },
    { id: "aprovado", nome: "Aprovado", texto: "Pedido confirmado e na fila da impressora." },
    { id: "imprimindo", nome: "Imprimindo", texto: "Sua peça está na impressora agora." },
    { id: "pronto", nome: "Pronto", texto: "Ficou pronta! Vamos combinar a entrega pelo WhatsApp." },
    { id: "enviado", nome: "Enviado", texto: "Seu pedido foi postado e está a caminho." },
    { id: "entregue", nome: "Entregue", texto: "Pedido entregue. Obrigado!" },
  ];

  let timer;
  function avisar(msg, erro = false, ms = 5000) {
    const el = $("#aviso");
    el.textContent = msg;
    el.classList.toggle("erro", erro);
    el.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => (el.hidden = true), ms);
  }
  function mostrar(tela) {
    ["carregando", "entrar", "senha", "pedidos"].forEach((t) => ($("#tela-" + t).hidden = t !== tela));
  }
  function traduzirErro(e) {
    const m = String(e?.message || e || "");
    if (/Invalid login/i.test(m)) return "E-mail ou senha incorretos.";
    if (/not confirmed/i.test(m)) return "Confirme seu e-mail pelo link que enviamos antes de entrar.";
    if (/already registered|already exists/i.test(m)) return "Esse e-mail já tem conta. Use a aba Entrar.";
    if (/Password should be|at least/i.test(m)) return "A senha precisa ter pelo menos 6 caracteres.";
    if (/provider is not enabled|Unsupported provider/i.test(m)) return "O login com Google ainda não foi ativado pela loja.";
    if (/rate limit|too many/i.test(m)) return "Muitas tentativas. Espere alguns minutos e tente de novo.";
    if (/fetch|network/i.test(m)) return "Sem conexão. Confira a internet e tente de novo.";
    return m;
  }

  // ---------- Entrar ----------
  let modo = "entrar";
  function definirModo(m) {
    modo = m;
    $("#aba-entrar").setAttribute("aria-selected", m === "entrar");
    $("#aba-criar").setAttribute("aria-selected", m === "criar");
    $("#campo-nome").hidden = m !== "criar";
    $("#c-enviar").textContent = m === "criar" ? "Criar conta" : "Entrar";
    $("#c-senha").autocomplete = m === "criar" ? "new-password" : "current-password";
    $("#esqueci").hidden = m === "criar";
  }
  $("#aba-entrar").addEventListener("click", () => definirModo("entrar"));
  $("#aba-criar").addEventListener("click", () => definirModo("criar"));

  $("#entrar-google").addEventListener("click", async () => {
    const { error } = await db.auth.signInWithOAuth({ provider: "google", options: { redirectTo: AQUI } });
    if (error) avisar(traduzirErro(error), true);
  });

  $("#form-entrar").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("#c-email").value.trim();
    const senha = $("#c-senha").value;
    const botao = $("#c-enviar");
    botao.disabled = true;
    try {
      if (modo === "criar") {
        const { data, error } = await db.auth.signUp({
          email, password: senha,
          options: { emailRedirectTo: AQUI, data: { full_name: $("#c-nome").value.trim() } },
        });
        if (error) throw error;
        if (!data.session) {
          avisar("Conta criada! Enviamos um link de confirmação para " + email + ". Abra o e-mail e confirme para entrar.", false, 12000);
          definirModo("entrar");
          return;
        }
      } else {
        const { error } = await db.auth.signInWithPassword({ email, password: senha });
        if (error) throw error;
      }
      $("#c-senha").value = "";
      mostrar("carregando");
      carregar();
    } catch (err) {
      avisar(traduzirErro(err), true, 7000);
    } finally {
      botao.disabled = false;
    }
  });

  $("#esqueci").addEventListener("click", async () => {
    const email = $("#c-email").value.trim();
    if (!email) { avisar("Digite seu e-mail no campo acima e toque de novo em Esqueci minha senha.", true); $("#c-email").focus(); return; }
    const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo: AQUI });
    if (error) avisar(traduzirErro(error), true);
    else avisar("Se esse e-mail tiver conta, mandamos um link para criar uma nova senha.", false, 9000);
  });

  $("#form-senha").addEventListener("submit", async (e) => {
    e.preventDefault();
    const { error } = await db.auth.updateUser({ password: $("#nova-senha").value });
    if (error) { avisar(traduzirErro(error), true); return; }
    avisar("Senha alterada.");
    carregar();
  });

  $("#sair").addEventListener("click", async () => {
    await db.auth.signOut();
    mostrar("entrar");
  });

  // ---------- Pedidos ----------
  function blocoRastreio(p) {
    const r = p.status !== "cancelado" && window.HPR_RASTREIO?.dePedido(p);
    if (!r) return "";
    return `<div class="pc-rastreio">
      <div class="pc-rastreio-cod">
        <span class="pc-rastreio-rotulo">Código de rastreio${r.nome ? ` (${esc(r.nome)})` : ""}</span>
        <span class="pc-rastreio-num">${esc(r.codigo)}</span>
      </div>
      <div class="pc-rastreio-acoes">
        <button type="button" class="botao botao-contorno botao-pequeno" data-copiar="${esc(r.codigo)}">Copiar código</button>
        <a class="botao botao-principal botao-pequeno" href="${esc(r.link)}" target="_blank" rel="noopener">Acompanhar a entrega</a>
      </div>
      ${r.alternativo ? `<p class="pc-rastreio-dica">No site dos Correios é só digitar as letras da imagem. Prefere sem isso? <a href="${esc(r.alternativo)}" target="_blank" rel="noopener">Veja no Melhor Rastreio</a>.</p>` : ""}
    </div>`;
  }
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-copiar]");
    if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.copiar); avisar("Código copiado."); }
    catch { avisar("Não consegui copiar. Segure o dedo no código para copiar.", true); }
  });

  // Carrinho: cada peça com a sua barrinha de produção
  function blocoProducao(p) {
    const itens = window.HPR_ITENS?.lista(p) || [];
    if (!itens.length || p.status === "cancelado") return "";
    const g = window.HPR_ITENS.progresso(itens);
    const aguardando = window.HPR_ITENS.comMedida(itens) && ["novo", "orcamento"].includes(p.status);
    return `<div class="pc-producao">
      ${aguardando ? `<p class="pc-aprovacao"><b>Orçamento em aprovação.</b> Como tem peça com medida personalizada, a gente calcula o valor e o prazo e só começa a imprimir depois que você aprovar.</p>` : ""}
      <div class="pc-prod-topo"><span>Produção das peças</span><b>${g.feitas} de ${g.total} prontas</b></div>
      <div class="barra-prod" role="progressbar" aria-valuemin="0" aria-valuemax="${g.total}" aria-valuenow="${g.feitas}" aria-label="Peças prontas"><i style="width:${g.pct}%"></i></div>
      <ul class="pc-itens">${itens.map((i) => `<li class="${i.feito >= i.qtd ? "pronto" : i.feito > 0 ? "andando" : ""}">
        <span class="pi-nome">${esc(i.nome)}${i.cor ? ` <small>${esc(i.cor)}</small>` : ""}${i.medida ? `<small class="pi-medida">Medida personalizada: ${esc(window.HPR_ITENS.textoMedida(i.medida))}</small>` : ""}</span>
        <span class="pi-estado">${i.feito >= i.qtd ? "Pronto" : `${i.feito} de ${i.qtd}`}</span>
      </li>`).join("")}</ul>
    </div>`;
  }

  function cartao(p) {
    const cancelado = p.status === "cancelado";
    const atual = Math.max(0, ETAPAS.findIndex((e) => e.id === p.status));
    const etapa = ETAPAS[atual];
    const quando = (st) => (p.historico || []).filter((h) => h.status === st).map((h) => h.em).pop();
    const data = (iso) => (iso ? new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }) : "");
    const passos = ETAPAS.map((e, i) => {
      const classe = cancelado ? "" : i < atual ? "feito" : i === atual ? "atual" : "";
      return `<li class="${classe}" ${i === atual && !cancelado ? 'aria-current="step"' : ""}><span class="ponto"></span><span class="nome">${e.nome}</span>${classe && quando(e.id) ? `<span class="quando">${data(quando(e.id))}</span>` : ""}</li>`;
    }).join("");
    const frete = Number(p.frete) > 0 ? Number(p.frete) : 0;
    const total = p.valor != null ? Number(p.valor) + frete : null;
    const falta = p.pago ? 0 : total != null ? total - Number(p.sinal || 0) : null;
    return `<article class="pedido-conta${cancelado ? " cancelado" : ""}">
      <div class="pc-topo"><span class="pc-codigo">${esc(p.id)}</span><span>Feito em ${data(p.criado_em)}</span></div>
      <h2>${esc(p.peca || "Pedido")}${p.quantidade > 1 && !(p.itens || []).length ? ` <span class="pc-qtd">× ${p.quantidade}</span>` : ""}</h2>
      ${cancelado ? `<p class="pc-status">Pedido cancelado. Qualquer dúvida, fale com a gente no WhatsApp.</p>` : `<p class="pc-status">${esc(etapa.texto)}</p>`}
      <ol class="etapas" aria-label="Andamento do pedido">${passos}</ol>
      ${blocoProducao(p)}
      ${blocoRastreio(p)}
      <dl class="pc-info">
        ${p.cor ? `<div><dt>Cor</dt><dd>${esc(p.cor)}</dd></div>` : ""}
        ${p.entrega ? `<div><dt>Entrega prevista</dt><dd>${new Date(p.entrega + "T12:00").toLocaleDateString("pt-BR")}</dd></div>` : p.prazo ? `<div><dt>Você pediu para</dt><dd>${esc(p.prazo)}</dd></div>` : ""}
        ${p.envio ? `<div><dt>Entrega</dt><dd>${esc(p.envio)}</dd></div>` : ""}
        ${p.valor != null && frete ? `<div><dt>Peças</dt><dd>${brl(p.valor)}</dd></div><div><dt>Frete</dt><dd>${brl(frete)}</dd></div>` : ""}
        ${p.valor != null ? `<div><dt>${frete ? "Total" : "Valor"}</dt><dd>${brl(total)}${falta > 0.004 ? (Number(p.sinal) > 0 ? ` <span class="pc-falta">(falta ${brl(falta)})</span>` : ` <span class="pc-falta">(a pagar)</span>`) : " <span class='pc-pago'>(pago)</span>"}</dd></div>` : ""}
        ${p.qtd_referencias ? `<div><dt>Imagens enviadas</dt><dd>${p.qtd_referencias}</dd></div>` : ""}
      </dl>
    </article>`;
  }

  const comLimite = (promessa, ms) =>
    Promise.race([promessa, new Promise((_, falha) => setTimeout(() => falha(new Error("tempo esgotado")), ms))]);

  let rodando = false, recuperando = false;
  async function carregar() {
    if (rodando) return;
    rodando = true;
    try { await montar(); } finally { rodando = false; }
  }
  async function montar() {
    let data = { session: null };
    try { ({ data } = await comLimite(db.auth.getSession(), 10000)); } catch {}
    if (recuperando) return;
    const sessao = data.session;
    if (!sessao) {
      let noAr = false;
      try { noAr = (await comLimite(fetch(`${cfg.url}/auth/v1/health`, { headers: { apikey: cfg.chave } }), 8000)).status < 500; } catch {}
      mostrar("entrar");
      if (!noAr) avisar("Estamos com uma instabilidade e não dá para entrar agora. Tente de novo em alguns minutos ou fale com a gente no WhatsApp.", true, 15000);
      return;
    }
    // Quem é da equipe vai direto para a oficina (?cliente=1 deixa ver os próprios pedidos)
    let equipe = false;
    try { ({ data: equipe } = await comLimite(db.rpc("eh_equipe"), 8000)); } catch {}
    if (equipe && !new URLSearchParams(location.search).has("cliente")) { location.replace("admin.html"); return; }
    if (recuperando) return;
    $("#ir-oficina").hidden = !equipe;
    mostrar("pedidos");
    const u = sessao.user;
    const nome = u.user_metadata?.full_name || u.user_metadata?.name || "";
    $("#ola").textContent = nome ? `Olá, ${nome.split(" ")[0]}!` : "Seus pedidos";
    $("#conta-email").textContent = `Conectado como ${u.email}`;
    $("#lista").innerHTML = `<p class="apoio">Carregando seus pedidos…</p>`;
    // meus_pedidos_v2 traz rastreio e frete; a versão antiga fica de reserva
    let { data: pedidos, error } = await db.rpc("meus_pedidos_v4");
    if (error) ({ data: pedidos, error } = await db.rpc("meus_pedidos_v3"));
    if (error) ({ data: pedidos, error } = await db.rpc("meus_pedidos_v2"));
    if (error) ({ data: pedidos, error } = await db.rpc("meus_pedidos"));
    if (error) {
      $("#lista").innerHTML = `<div class="vazio"><strong>Não consegui carregar seus pedidos</strong>${esc(traduzirErro(error))}</div>`;
      return;
    }
    if (!pedidos?.length) {
      $("#lista").innerHTML = `<div class="vazio"><strong>Nenhum pedido por aqui ainda</strong>Faça um pedido pelo site usando o e-mail ${esc(u.email)} e ele aparece nesta página.<a class="botao botao-principal" href="./#pedido">Fazer um pedido</a></div>`;
      return;
    }
    $("#lista").innerHTML = pedidos.map(cartao).join("");
  }

  if (!db) {
    mostrar("entrar");
    // Sem a biblioteca nada aqui funciona: trava os botões e deixa o aviso fixo, em vez de falhar ao tocar em Entrar
    document.querySelectorAll("#tela-entrar button, #tela-entrar input").forEach((el) => (el.disabled = true));
    avisar("Não consegui carregar o sistema de login. Recarregue a página ou fale com a gente no WhatsApp.", true, 2 ** 31 - 1);
    return;
  }
  db.auth.onAuthStateChange((evento) => {
    if (evento === "PASSWORD_RECOVERY") { recuperando = true; mostrar("senha"); }
    else if (evento === "SIGNED_IN") setTimeout(carregar, 0);
  });
  const erroUrl = new URLSearchParams(location.hash.slice(1)).get("error_description") || new URLSearchParams(location.search).get("error_description");
  if (erroUrl) avisar(traduzirErro(erroUrl), true, 9000);
  carregar();
})();
