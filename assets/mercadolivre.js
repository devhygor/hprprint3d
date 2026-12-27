// Oficina > Mercado Livre: ligar a conta, trazer pedidos, publicar peças e consultar taxas e envio.
// Quem fala com o Mercado Livre é a função "mercadolivre" do Supabase; aqui só ficam as telas.
(function () {
  const O = window.Oficina;
  const P = window.Precificador;
  const { estado, $, brl, esc, db, avisar } = O;
  let conta = null;     // resposta de "situacao"; null = ainda não perguntou
  let anuncios = [];    // tabela ml_anuncios
  let pecaAberta = null;
  let precoAberto = () => NaN;
  const categorias = {}; // id da peça -> categoria usada na conta das taxas
  const BUSCAR_A_CADA = 10 * 60000;

  async function chamar(acao, corpo = {}) {
    const { data, error } = await db.functions.invoke("mercadolivre", { body: { acao, ...corpo } });
    if (!error) return data;
    let j = null;
    try { j = await error.context.json(); } catch {}
    const e = new Error(j?.erro || "a função do Mercado Livre não respondeu");
    e.semFuncao = !j?.erro; // não instalada (ou o Supabase está fora)
    throw e;
  }
  const conectado = () => !!conta?.conectado;
  async function verSituacao() {
    try { conta = await chamar("situacao"); }
    catch (e) { conta = { conectado: false, semFuncao: e.semFuncao, erro: e.semFuncao ? "" : e.message }; }
    return conta;
  }
  async function lerAnuncios() {
    const { data, error } = await db.from("ml_anuncios").select("*").order("criado_em");
    if (!error) anuncios = data || [];
  }

  // ---------- Pedidos ----------
  let buscando = null;
  function buscarPedidos() {
    buscando ||= chamar("sincronizar").finally(() => (buscando = null));
    return buscando;
  }
  // Ao abrir a tela Hoje: busca o que os avisos automáticos possam ter perdido, sem incomodar
  async function emDia() {
    if (!conta) await verSituacao();
    if (!conectado() || Date.now() - new Date(conta.sincronizado_em || 0) < BUSCAR_A_CADA) return;
    conta.sincronizado_em = new Date().toISOString();
    try {
      const r = await buscarPedidos();
      if (r.novos || r.mudaram) { await O.pedidos.carregar(); if (!$("#tela-hoje").hidden) O.desenharHoje(); }
    } catch (e) { conta.erro = e.message; }
  }

  // ---------- Ligação com a conta ----------
  function passos() {
    const retorno = conta.retorno || `${window.HPR_SUPABASE.url}/functions/v1/mercadolivre`;
    return `<details class="ajuda">
      <summary>Como ligar a conta (uma vez só)</summary>
      <ol>
        <li>No Supabase, abra <b>SQL Editor</b>, cole o arquivo <a href="https://github.com/devhygor/hprprint3d/blob/main/docs/supabase.sql" target="_blank" rel="noopener">docs/supabase.sql</a> inteiro e toque em <b>Run</b>.</li>
        <li>Em <b>Edge Functions</b>, crie a função <code>mercadolivre</code> com <a href="https://github.com/devhygor/hprprint3d/blob/main/supabase/functions/mercadolivre/index.ts" target="_blank" rel="noopener">este arquivo</a> e desligue <b>Verify JWT</b> nela.</li>
        <li>Entre em <a href="https://developers.mercadolivre.com.br/devcenter" target="_blank" rel="noopener">developers.mercadolivre.com.br/devcenter</a> com a conta que vende (a principal, não a de um colaborador) e crie um aplicativo.</li>
        <li>No aplicativo, use este endereço na <b>URL de redirecionamento</b> e na <b>URL de notificações</b>:<br><code class="ml-url">${esc(retorno)}</code></li>
        <li>Permita ler, escrever e acesso offline. Nos avisos (tópicos), marque <b>orders_v2</b> e <b>shipments</b>.</li>
        <li>No Supabase, em <b>Edge Functions → Secrets</b>, crie <code>ML_CLIENT_ID</code> com o número do aplicativo e <code>ML_CLIENT_SECRET</code> com a chave secreta.</li>
        <li>Volte aqui e toque em <b>Conectar</b>.</li>
      </ol>
      <p>A chave secreta fica só no Supabase. Não mande para ninguém nem coloque no site.</p>
    </details>`;
  }
  function desenharConexao() {
    const quando = conta.sincronizado_em ? new Date(conta.sincronizado_em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
    const erro = conta.erro ? `<p class="dica alerta">${esc(conta.erro)}</p>` : "";
    $("#ml-conexao").innerHTML = `<section class="painel ml-conexao" aria-labelledby="ml-conexao-nome">
      <div class="ml-linha">
        <div><h2 class="titulo-painel" id="ml-conexao-nome">Mercado Livre</h2>
          <p class="apoio">${conectado()
            ? `Conectado${conta.apelido ? ` como <b>${esc(conta.apelido)}</b>` : ""}. As vendas pagas entram sozinhas em Pedidos.${quando ? ` Última conferência: ${quando}.` : ""}`
            : "Ligue a conta para as vendas entrarem sozinhas, publicar as peças daqui e ver as taxas de verdade."}</p></div>
        ${conectado() ? `<button class="botao botao-contorno botao-pequeno" type="button" data-ml="buscar">Buscar pedidos agora</button>`
          : conta.configurado ? `<button class="botao botao-principal" type="button" data-ml="conectar">Conectar</button>`
          : `<button class="botao botao-contorno botao-pequeno" type="button" data-ml="conferir">Conferir de novo</button>`}
      </div>
      ${erro}
      ${conectado() ? "" : passos()}
    </section>`;
  }
  // Tela Canais: mostra a ligação e, se estiver conectada, redesenha a peça com anúncios e taxas da conta
  async function abrirCanais(redesenharPeca) {
    const tinha = conectado();
    await verSituacao();
    if (conectado()) await lerAnuncios();
    desenharConexao();
    if (conectado() || tinha) redesenharPeca();
  }

  $("#ml-conexao").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-ml]");
    if (!b) return;
    b.disabled = true;
    try {
      if (b.dataset.ml === "conectar") { location.href = (await chamar("conectar")).url; return; }
      if (b.dataset.ml === "conferir") { await verSituacao(); desenharConexao(); return; }
      b.textContent = "Buscando…";
      const r = await buscarPedidos();
      await verSituacao();
      desenharConexao();
      const partes = [r.novos && `${r.novos} pedido${r.novos > 1 ? "s novos" : " novo"}`, r.mudaram && `${r.mudaram} atualizado${r.mudaram > 1 ? "s" : ""}`].filter(Boolean);
      avisar(r.falhas ? "Algumas vendas não entraram. Veja o motivo no painel do Mercado Livre." : partes.length ? `Mercado Livre: ${partes.join(" e ")}.` : "Nenhuma venda nova no Mercado Livre.", !!r.falhas, 6000);
    } catch (err) {
      avisar(err.message, true, 9000);
      await verSituacao();
      desenharConexao();
    }
  });

  // ---------- Peça: anúncios e taxas ----------
  function pacoteDe(peca) {
    const F = window.HPR_FRETE;
    const c = peca.caracteristicas || {};
    const gramas = P.num(peca.gramas) / Math.max(1, P.num(peca.pecasPorImpressao, 1));
    return F.caixa(F.config(estado.site), { caracteristicas: { ...c, peso: c.peso || gramas } }, 1);
  }
  async function custos(peca, preco, extra = {}) {
    const r = await chamar("custos", { nome: peca.nome, preco, pacote: pacoteDe(peca), categoria: categorias[peca.id] || anuncios.find((a) => a.peca_id === peca.id)?.categoria, ...extra });
    if (r.categoria) categorias[peca.id] = r.categoria;
    return r;
  }

  const SITUACOES = { active: "No ar", paused: "Pausado", closed: "Encerrado", under_review: "Em análise", inactive: "Inativo", payment_required: "Aguardando pagamento" };
  function desenharPeca(peca, preco) {
    pecaAberta = peca;
    precoAberto = preco;
    const alvo = $("#ml-peca");
    if (!conectado()) { alvo.innerHTML = ""; return; }
    const meus = anuncios.filter((a) => a.peca_id === peca.id && a.situacao !== "closed");
    alvo.innerHTML = `<h3 class="ml-sub">Anúncios no Mercado Livre</h3>
      ${meus.length ? `<ul class="ml-anuncios">${meus.map((a) => `<li data-item="${esc(a.item_id)}">
        <span class="ml-nome">${/^https:\/\//.test(a.link || "") ? `<a href="${esc(a.link)}" target="_blank" rel="noopener">${esc(a.titulo || a.item_id)}</a>` : esc(a.titulo || a.item_id)}
          <small>${esc([SITUACOES[a.situacao] || a.situacao, a.cor].filter(Boolean).join(", "))}</small></span>
        <label class="campo">Preço (R$)<input type="number" step="0.01" min="1" inputmode="decimal" data-ml-campo="preco" value="${P.num(a.preco).toFixed(2)}"></label>
        <label class="campo">Unidades<input type="number" step="1" min="0" inputmode="numeric" data-ml-campo="quantidade" value="${a.quantidade ?? 0}"></label>
        <button class="botao botao-contorno botao-pequeno" type="button" data-ml-item="salvar">Salvar no anúncio</button>
        ${["active", "paused"].includes(a.situacao) ? `<button class="botao botao-contorno botao-pequeno" type="button" data-ml-item="${a.situacao === "active" ? "paused" : "active"}">${a.situacao === "active" ? "Pausar" : "Reativar"}</button>` : ""}
      </li>`).join("")}</ul>` : `<p class="dica">Esta peça ainda não tem anúncio ligado.</p>`}
      <div class="acoes"><button class="botao botao-principal" type="button" data-ml-abrir>Publicar no Mercado Livre</button></div>
      <details class="ajuda"><summary>Ligar anúncio que já existe</summary>
        <div class="linha-busca"><label class="campo">Link ou código do anúncio<input id="ml-vincular" placeholder="MLB1234567890"></label>
        <button class="botao botao-contorno" type="button" data-ml-vincular>Ligar</button></div>
        <p class="dica">Assim, a venda desse anúncio já entra com a peça certa e o custo dela.</p></details>`;
  }
  const redesenhar = () => { if (pecaAberta && $("#ml-peca")) desenharPeca(pecaAberta, precoAberto); };

  $("#canais-peca").addEventListener("click", async (e) => {
    if (e.target.closest("[data-ml-abrir]")) { abrirPublicar(); return; }
    const ligar = e.target.closest("[data-ml-vincular]");
    const mudar = e.target.closest("[data-ml-item]");
    if (!ligar && !mudar) return;
    const b = ligar || mudar;
    const linha = b.closest("[data-item]");
    b.disabled = true;
    try {
      if (ligar) {
        await chamar("vincular", { anuncio: $("#ml-vincular").value, peca: pecaAberta.id });
        avisar("Anúncio ligado à peça.");
      } else if (mudar.dataset.mlItem === "salvar") {
        const valor = (c) => P.num(linha.querySelector(`[data-ml-campo="${c}"]`).value, NaN);
        const a = anuncios.find((x) => x.item_id === linha.dataset.item);
        const corpo = { item: a.item_id };
        if (valor("preco") !== P.num(a.preco)) corpo.preco = valor("preco");
        if (valor("quantidade") !== P.num(a.quantidade)) corpo.quantidade = valor("quantidade");
        await chamar("mudar", corpo);
        avisar("Anúncio atualizado no Mercado Livre.");
      } else {
        await chamar("mudar", { item: linha.dataset.item, situacao: mudar.dataset.mlItem });
        avisar(mudar.dataset.mlItem === "paused" ? "Anúncio pausado." : "Anúncio de volta ao ar.");
      }
      await lerAnuncios();
      redesenhar();
    } catch (err) {
      b.disabled = false;
      avisar(err.message, true, 9000);
    }
  });

  // ---------- Publicar ----------
  const dlg = $("#dlg-ml");
  let publicando = null; // { peca, atributos }
  const erroForm = (msg) => { $("#ml-erro").hidden = !msg; $("#ml-erro").textContent = msg || ""; };

  // O que já dá para preencher com o cadastro da peça
  function sugestao(a, peca) {
    const c = peca.caracteristicas || {};
    const cm = (v) => (P.num(v) > 0 ? `${String(v).replace(",", ".")} cm` : "");
    const porId = {
      BRAND: "HPR Print 3D", MODEL: peca.nome, COLOR: $("#ml-cor").value, MATERIAL: c.material, MAIN_MATERIAL: c.material,
      HEIGHT: cm(c.altura), WIDTH: cm(c.largura), LENGTH: cm(c.profundidade), DEPTH: cm(c.profundidade),
    };
    if (a.id === "EMPTY_GTIN_REASON") return a.valores.find((v) => /artesan/i.test(v.nome))?.nome || "";
    return porId[a.id] || "";
  }
  function campoAtributo(a, peca) {
    const v = String(sugestao(a, peca) || "");
    const nome = a.id === "EMPTY_GTIN_REASON" ? "Por que não tem código de barras" : a.nome;
    const rotulo = `${esc(nome)}${a.obrigatorio ? "" : " <small>(opcional)</small>"}`;
    if (["list", "boolean"].includes(a.tipo) && a.valores.length)
      return `<label class="campo"><span>${rotulo}</span><select data-atributo="${esc(a.id)}"><option value="">Escolha…</option>${a.valores.map((x) => `<option value="${esc(x.id)}" ${x.nome.toLowerCase() === v.toLowerCase() ? "selected" : ""}>${esc(x.nome)}</option>`).join("")}</select></label>`;
    const dica = a.tipo === "number_unit" ? `Ex.: 10 ${a.unidade}` : "";
    return `<label class="campo"><span>${rotulo}</span><input data-atributo="${esc(a.id)}" list="ml-op-${esc(a.id)}" value="${esc(v)}" placeholder="${esc(dica)}" maxlength="255">
      <datalist id="ml-op-${esc(a.id)}">${a.valores.map((x) => `<option value="${esc(x.nome)}">`).join("")}</datalist></label>`;
  }
  async function carregarAtributos() {
    const categoria = $("#ml-categoria").value;
    const alvo = $("#ml-atributos");
    publicando.atributos = null;
    $("#ml-publicar").disabled = true;
    if (!categoria) { alvo.innerHTML = ""; return; }
    alvo.innerHTML = `<p class="dica">Vendo o que essa categoria pede…</p>`;
    try {
      const { atributos } = await chamar("atributos", { categoria });
      if ($("#ml-categoria").value !== categoria || !publicando) return;
      publicando.atributos = atributos;
      alvo.innerHTML = `<div class="duas">${atributos.map((a) => campoAtributo(a, publicando.peca)).join("")}</div>`;
      $("#ml-publicar").disabled = false;
    } catch (e) { alvo.innerHTML = ""; erroForm(e.message); }
  }
  let esperaSobra;
  async function mostrarSobra() {
    const { peca } = publicando;
    const preco = P.num($("#ml-preco").value);
    const alvo = $("#ml-sobra");
    if (!(preco > 0) || !$("#ml-categoria").value) { alvo.textContent = ""; return; }
    const pedido = `${preco}|${$("#ml-tipo").value}|${$("#ml-categoria").value}`;
    publicando.pedido = pedido;
    alvo.textContent = "Consultando taxas e envio na conta…";
    const r = await custos(peca, preco, { tipo: $("#ml-tipo").value, categoria: $("#ml-categoria").value }).catch(() => null);
    if (publicando?.pedido !== pedido) return;
    if (r?.comissao == null || r?.envio == null) { alvo.textContent = "O Mercado Livre não informou as taxas agora."; return; }
    const custo = P.precificar(peca, estado.config).custo.total;
    const sobra = preco - r.comissao - r.envio - custo - preco * P.num(estado.config.impostoPct) / 100;
    alvo.innerHTML = `Comissão ${brl(r.comissao)}, envio ${brl(r.envio)} e custo da peça ${brl(custo)}: <b class="${sobra < 0 ? "neg" : "pos"}">sobra ${brl(sobra)}</b>.`;
  }

  async function abrirPublicar() {
    const peca = pecaAberta;
    if (!peca) return;
    publicando = { peca, atributos: null };
    erroForm("");
    $("#ml-titulo").value = String(peca.nome).slice(0, 60);
    const preco = precoAberto();
    $("#ml-preco").value = preco > 0 ? preco.toFixed(2) : "";
    $("#ml-quantidade").value = 5;
    $("#ml-prazo").value = 3;
    $("#ml-tipo").value = "gold_special";
    const usadas = new Set(anuncios.filter((a) => a.peca_id === peca.id && a.situacao !== "closed").map((a) => a.cor));
    const cores = (peca.cores || []).map((c) => c.nome).filter(Boolean);
    $("#ml-cor").innerHTML = (cores.length ? cores : [""]).map((c) => `<option value="${esc(c)}" ${usadas.has(c) ? "disabled" : ""}>${esc(c || "Cor única")}${usadas.has(c) ? " (já tem anúncio)" : ""}</option>`).join("");
    const livre = [...$("#ml-cor").options].find((o) => !o.disabled);
    if (!livre) { avisar("Todas as cores desta peça já têm anúncio.", true); return; }
    livre.selected = true;
    $("#ml-descricao").value = peca.descricao || "";
    const cx = pacoteDe(peca);
    $("#ml-pacote").textContent = `Pacote: ${cx.comprimento} × ${cx.largura} × ${cx.altura} cm, ${cx.peso} g.${cx.origem === "peca" ? "" : " Faltam medidas no cadastro: confira antes, porque o Mercado Livre cobra pelo pacote."} Fotos: ${Math.min(10, (peca.fotos || []).length)}.`;
    $("#ml-sobra").textContent = "";
    $("#ml-atributos").innerHTML = "";
    $("#ml-categoria").innerHTML = `<option value="">Procurando a categoria…</option>`;
    $("#ml-publicar").disabled = true;
    dlg.showModal();
    try {
      const { categorias: achadas } = await chamar("sugerir", { nome: peca.nome });
      if (publicando?.peca !== peca) return;
      $("#ml-categoria").innerHTML = achadas.length
        ? achadas.map((c) => `<option value="${esc(c.id)}">${esc(c.nome)}</option>`).join("")
        : `<option value="">Nenhuma categoria encontrada</option>`;
      if (!achadas.length) { erroForm("O Mercado Livre não reconheceu a peça pelo nome. Mude o título para algo mais descritivo."); return; }
      mostrarSobra();
      await carregarAtributos();
    } catch (e) { erroForm(e.message); }
  }
  // Título novo pode achar categoria melhor
  $("#ml-titulo").addEventListener("change", async () => {
    const atual = publicando;
    const nome = $("#ml-titulo").value.trim();
    if (!nome) return;
    try {
      const { categorias: achadas } = await chamar("sugerir", { nome });
      if (publicando !== atual || !achadas.length) return;
      const antes = $("#ml-categoria").value;
      const lista = achadas.some((c) => c.id === antes) ? achadas : [...achadas, ...[...$("#ml-categoria").options].filter((o) => o.value && o.value === antes).map((o) => ({ id: o.value, nome: o.textContent }))];
      $("#ml-categoria").innerHTML = lista.map((c) => `<option value="${esc(c.id)}">${esc(c.nome)}</option>`).join("");
      if (antes) $("#ml-categoria").value = antes;
      else { erroForm(""); mostrarSobra(); await carregarAtributos(); }
    } catch { /* fica com a lista que já estava */ }
  });
  $("#ml-categoria").addEventListener("change", () => { erroForm(""); mostrarSobra(); carregarAtributos(); });
  $("#ml-tipo").addEventListener("change", mostrarSobra);
  $("#ml-preco").addEventListener("input", () => { clearTimeout(esperaSobra); esperaSobra = setTimeout(() => publicando && mostrarSobra(), 700); });
  $("#ml-cor").addEventListener("change", () => {
    const campo = $('#ml-atributos [data-atributo="COLOR"]');
    if (!campo) return;
    const cor = $("#ml-cor").value;
    campo.value = campo.tagName === "SELECT" ? [...campo.options].find((o) => o.textContent.toLowerCase() === cor.toLowerCase())?.value || "" : cor;
  });
  $("#ml-fechar").addEventListener("click", () => dlg.close());
  dlg.addEventListener("close", () => (publicando = null));

  $("#ml-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!publicando?.atributos) return;
    const { peca, atributos } = publicando;
    const lidos = atributos.map((a) => {
      const campo = $(`#ml-atributos [data-atributo="${a.id}"]`);
      return { a, campo, valor: campo.value.trim() };
    });
    const falta = lidos.find((x) => x.a.obrigatorio && !x.valor);
    if (falta) { erroForm(`Preencha "${falta.a.nome}".`); falta.campo.focus(); return; }
    erroForm("");
    const b = $("#ml-publicar");
    b.disabled = true;
    b.textContent = "Publicando…";
    try {
      const r = await chamar("publicar", {
        peca: peca.id, titulo: $("#ml-titulo").value, preco: P.num($("#ml-preco").value), quantidade: P.num($("#ml-quantidade").value),
        tipo: $("#ml-tipo").value, prazo: P.num($("#ml-prazo").value), cor: $("#ml-cor").value, categoria: $("#ml-categoria").value,
        descricao: $("#ml-descricao").value, pacote: pacoteDe(peca),
        atributos: lidos.filter((x) => x.valor).map((x) => (x.campo.tagName === "SELECT" ? { id: x.a.id, value_id: x.valor } : { id: x.a.id, value_name: x.valor })),
      });
      dlg.close();
      avisar(`Anúncio ${r.item} publicado. ${(r.avisos || []).join(" ")}`, !!r.avisos?.length, 9000);
      await lerAnuncios();
      redesenhar();
    } catch (err) { erroForm(err.message); }
    finally { b.disabled = false; b.textContent = "Publicar anúncio"; }
  });

  // ---------- Volta da autorização (admin.html?ml=...) ----------
  const VOLTAS = {
    ok: ["Mercado Livre conectado. Toque em Buscar pedidos agora para trazer as vendas em aberto.", false],
    recusado: ["A autorização foi cancelada no Mercado Livre.", true],
    expirou: ["A autorização demorou demais. Toque em Conectar de novo.", true],
    erro: ["O Mercado Livre não liberou o acesso. Confira o número do aplicativo, a chave secreta e a URL de redirecionamento.", true],
  };
  const volta = VOLTAS[new URLSearchParams(location.search).get("ml")];
  if (volta) {
    history.replaceState(null, "", location.pathname);
    // Espera a oficina abrir para mostrar o resultado na tela certa
    const t = setInterval(() => {
      if ($("#abas").hidden) return;
      clearInterval(t);
      O.mostrar("canais");
      avisar(volta[0], volta[1], 10000);
    }, 200);
  }

  O.ml = { conectado, custos, emDia, abrirCanais, desenharPeca };
})();
