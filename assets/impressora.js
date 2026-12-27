// Oficina > Impressora: fila de impressão da Bambu Lab A1.
// Quem fatia, abre no Bambu Studio e fala com a impressora é o programa impressora/agente.py, no computador da oficina.
(function () {
  const O = window.Oficina;
  const H = window.HPR_ITENS;
  const { estado, $, esc, db, avisar, erroLegivel, gravarAjuste } = O;
  const Ped = O.pedidos;

  const NA_IMPRESSORA = ["enviando", "imprimindo", "cancelando"];
  const FIM = ["concluida", "falhou", "cancelada"];
  const ETIQUETA = {
    nova: "Falta fatiar", fatiando: "Fatiando", pronta: "Pronta para imprimir", abrir: "Abrindo no Bambu Studio", liberada: "Esperando a impressora",
    enviando: "Enviando", imprimindo: "Imprimindo", cancelando: "Parando", concluida: "Terminou", falhou: "Não deu certo", cancelada: "Cancelada",
  };
  const SEM_SINAL = 60 * 1000; // o programa avisa a cada 15 s; sem isso por 1 min, está desligado
  const MAX_ARQUIVO = 50 * 1024 * 1024;
  const CARRETEL_EXTERNO = 254;

  let fila = [];
  let situacao = null; // última notícia do programa: { ...situacao, recebida }
  let modo = "handy";
  let atrasada = false; // a última leitura da fila falhou
  let leitura = 0, aplicada = 0; // para uma resposta lenta não passar por cima de uma mais nova
  let canal = null, relogio = null;
  let liberando = null; // impressão aberta na janela de liberar

  const visivel = () => !$("#tela-impressora").hidden;
  const ligado = () => !!situacao && Date.now() - situacao.recebida < SEM_SINAL;
  const conectada = () => ligado() && situacao.conectada;
  const material = (t) => String(t || "").trim().toUpperCase().replace(/\s+/g, " "); // PLA e PLA-CF são diferentes
  const corCss = (c) => (/^#[0-9a-f]{6}$/i.test(c || "") ? c : "transparent");
  const bolinha = (c) => `<i class="imp-cor" style="--cor:${corCss(c)}"></i>`;
  const mesaDe = (imp, n = imp.mesa) => (imp.info?.mesas || []).find((m) => m.indice === n);
  const duracao = (min) => (min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}` : `${Math.max(1, min)} min`);
  const termina = (min) => new Date(Date.now() + min * 60000).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  function conta(imp) {
    const m = mesaDe(imp);
    return m ? [m.segundos > 0 && duracao(Math.round(m.segundos / 60)), m.gramas > 0 && `${Math.round(m.gramas).toLocaleString("pt-BR")} g`].filter(Boolean).join(", ") : "";
  }

  // ---------- Banco ----------
  async function carregar() {
    const vez = ++leitura;
    const recentes = () => db.from("impressoes").select("*").order("criado_em", { ascending: false });
    const [abertas, antigas, s, a] = await Promise.all([
      recentes().eq("resolvida", false),
      recentes().eq("resolvida", true).limit(100),
      db.from("impressoras").select("*").eq("id", "a1").maybeSingle(),
      db.from("ajustes").select("valor").eq("chave", "impressora").maybeSingle(),
    ]);
    const erro = abertas.error || antigas.error || s.error || a.error;
    if (erro) throw erro;
    if (vez < aplicada) return;
    aplicada = vez;
    atrasada = false;
    // Entre uma leitura e outra a impressão pode ter mudado de lista: cada uma entra uma vez só
    fila = [...new Map([...antigas.data, ...abertas.data].map((i) => [i.id, i])).values()].sort((x, y) => y.criado_em.localeCompare(x.criado_em));
    // Na primeira leitura vale a hora do banco; depois, a hora em que a notícia chega (o relógio daqui pode estar errado)
    if (s.data && !(new Date(s.data.visto_em) <= new Date(situacao?.visto_em))) situacao = { ...s.data.situacao, visto_em: s.data.visto_em, recebida: Math.min(Date.now(), new Date(s.data.visto_em).getTime()) };
    modo = a.data?.valor?.modo === "direto" ? "direto" : "handy";
  }
  async function mudar(imp, de, campos) {
    const { data, error } = await db.from("impressoes").update(campos).eq("id", imp.id).in("status", de).select();
    if (error) throw error;
    if (!data?.length) throw new Error("essa impressão mudou enquanto a tela estava aberta. Confira e tente de novo");
    Object.assign(imp, data[0]);
  }
  function ouvir() {
    if (!canal) {
      canal = db.channel("impressora")
        .on("postgres_changes", { event: "*", schema: "public", table: "impressoes" }, atualizar)
        .on("postgres_changes", { event: "*", schema: "public", table: "impressoras" }, (ev) => {
          if (!ev.new?.situacao) return;
          situacao = { ...ev.new.situacao, visto_em: ev.new.visto_em, recebida: Date.now() };
          desenharSituacao();
        })
        .subscribe();
    }
    relogio ||= setInterval(() => { if (visivel()) atrasada ? atualizar() : desenharSituacao(); }, 15000);
  }
  async function atualizar() {
    if (!visivel()) return;
    try { await carregar(); } catch { atrasada = true; } // o relógio tenta de novo
    desenhar();
  }

  // ---------- Desenho ----------
  function desenharSituacao() {
    const alvo = $("#imp-situacao");
    if (!ligado()) {
      alvo.innerHTML = `<h2 class="titulo-painel">Computador da oficina desligado</h2><p>${situacao ? "O programa da impressora não está aberto. Abra o iniciar.bat no computador." : "Falta ligar o programa no computador da oficina. O passo a passo está no fim desta página."} Enquanto isso, dá para montar a fila e baixar os arquivos.</p>`;
      desenharFila();
      return;
    }
    const semFatiador = situacao.fatiador === false ? `<p class="dica alerta">O programa não achou o Bambu Studio no computador, então só aceita arquivos já fatiados.</p>` : "";
    if (modo === "handy") {
      alvo.innerHTML = `<h2 class="titulo-painel">Computador da oficina ligado</h2><p>O andamento da impressão continua no Bambu Handy.</p>${semFatiador}`;
      desenharFila();
      return;
    }
    const imprimindo = ["preparando", "imprimindo", "pausada"].includes(situacao.estado);
    const imp = fila.find((i) => NA_IMPRESSORA.includes(i.status));
    const titulo = !situacao.conectada ? "A1 sem conexão" : { livre: "A1 livre", preparando: "A1 se preparando", imprimindo: "A1 imprimindo", pausada: "A1 pausada" }[situacao.estado] || "A1 conectada";
    const pct = Math.min(100, Math.max(0, Number(situacao.progresso) || 0));
    alvo.innerHTML = `<h2 class="titulo-painel">${titulo}${situacao.simulada ? " (simulação)" : ""}</h2>
      ${!situacao.conectada ? `<p>${situacao.sem_envio ? "O programa ainda não tem os dados da impressora. Rode iniciar.bat --configurar no computador." : "O programa está aberto, mas não encontra a impressora. Confira se ela está ligada, na mesma rede e em modo desenvolvedor."}</p>` : ""}
      ${situacao.conectada && imprimindo ? `<p>${esc(imp ? imp.nome : situacao.trabalho || "Trabalho iniciado fora do site")}</p>
        <div class="hoje-progresso"><span class="barra-prod" role="progressbar" aria-label="Andamento da impressão" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></span><b>${pct}%</b></div>
        ${situacao.restante_min > 0 ? `<p>Faltam ${duracao(situacao.restante_min)}, termina perto das ${termina(situacao.restante_min)}.</p>` : ""}` : ""}
      ${situacao.conectada ? `<ul class="imp-lugares">${(situacao.lugares || []).filter((l) => l.tipo).map((l) => `<li>${bolinha(l.cor)}${esc(l.nome)}: ${esc(l.tipo)}</li>`).join("")}</ul>` : ""}
      ${semFatiador}`;
    desenharFila();
  }

  function acoes(imp) {
    const b = (acao, texto, principal = false) => `<button class="botao ${principal ? "botao-principal" : "botao-contorno"} botao-pequeno" type="button" data-imp="${acao}" data-id="${esc(imp.id)}">${texto}</button>`;
    const baixar = b("baixar", "Baixar arquivo");
    switch (imp.status) {
      case "nova": return baixar + b("feita", "Já imprimi") + b("tirar", "Tirar da fila");
      case "pronta":
        return (modo === "direto" ? (conectada() ? b("liberar", "Imprimir", true) : "") : ligado() ? b("abrir", "Abrir no Bambu Studio", true) : "")
          + baixar + b("feita", "Já imprimi") + b("tirar", "Tirar da fila");
      case "abrir": case "liberada": return b("voltar", "Cancelar");
      case "enviando": case "imprimindo": return b("parar", "Parar impressão");
      case "concluida": return imp.resolvida ? b("repetir", "Imprimir de novo") : b("certo", imp.pedido_id ? `Deu certo: marcar ${imp.quantidade} ${imp.quantidade > 1 ? "prontas" : "pronta"}` : "Deu certo", true) + b("errado", "Saiu com defeito");
      case "falhou": case "cancelada": return imp.fatiado || imp.arquivo ? b("repetir", "Tentar de novo") + (imp.resolvida ? "" : b("arquivar", "Dispensar")) : "";
      default: return "";
    }
  }

  function linha(imp) {
    const m = mesaDe(imp);
    const detalhes = [imp.pedido_id && `Pedido ${imp.pedido_id}`, `${imp.quantidade} ${imp.quantidade > 1 ? "peças" : "peça"}`, imp.cor, conta(imp)].filter(Boolean).map(esc).join(" · ");
    const pct = imp.status === "imprimindo" ? ` ${imp.progresso}%` : "";
    return `<li class="imp-item" data-status="${imp.status}">
      <div class="imp-nome"><b>${esc(imp.nome)}</b><span>${detalhes}</span>
        ${m?.filamentos?.length ? `<span class="imp-cores">${m.filamentos.map((f) => `<span>${bolinha(f.cor)}${esc(f.tipo)}</span>`).join("")}</span>` : ""}
        ${imp.mensagem ? `<span class="${imp.status === "falhou" ? "imp-erro" : ""}">${esc(imp.mensagem)}</span>` : ""}
      </div>
      <span class="imp-status">${ETIQUETA[imp.status]}${pct}</span>
      <div class="imp-acoes">${acoes(imp)}</div>
    </li>`;
  }

  let filaDesenhada = "";
  function desenharFila() {
    const ativas = fila.filter((i) => !FIM.includes(i.status) || !i.resolvida)
      .sort((a, b) => NA_IMPRESSORA.includes(b.status) - NA_IMPRESSORA.includes(a.status) || a.criado_em.localeCompare(b.criado_em));
    const antigas = fila.filter((i) => FIM.includes(i.status) && i.resolvida).slice(0, 8);
    const html = (atrasada ? `<p class="dica alerta" role="status">Não consegui atualizar a fila agora. Ela pode estar desatualizada; vou tentar de novo sozinho.</p>` : "")
      + (ativas.length ? `<ul class="imp-lista">${ativas.map(linha).join("")}</ul>` : `<p class="dica">Nada na fila. Coloque um arquivo abaixo.</p>`)
      + (antigas.length ? `<details class="imp-antigas"${$("#imp-fila .imp-antigas")?.open ? " open" : ""}><summary>Últimas impressões</summary><ul class="imp-lista">${antigas.map(linha).join("")}</ul></details>` : "");
    if (html === filaDesenhada) return; // não rouba o foco de quem está usando os botões
    filaDesenhada = html;
    const foco = document.activeElement?.closest?.("#imp-fila [data-imp]");
    $("#imp-fila").innerHTML = html;
    if (foco) $(`#imp-fila [data-id="${foco.dataset.id}"][data-imp="${foco.dataset.imp}"]`)?.focus();
  }

  // Peças do item que já estão na fila, imprimindo ou esperando alguém conferir
  const naFila = (pedidoId, k) => fila.filter((i) => i.pedido_id === pedidoId && i.item === k && !i.resolvida && !["falhou", "cancelada"].includes(i.status)).reduce((n, i) => n + i.quantidade, 0);
  // O que falta colocar na fila dos pedidos aprovados
  function pendentes() {
    return estado.pedidos.filter((p) => ["aprovado", "imprimindo"].includes(p.status))
      .sort((a, b) => (a.entrega || "9999").localeCompare(b.entrega || "9999"))
      .flatMap((p) => H.lista(p).map((i, k) => ({ p, i, k, falta: i.qtd - i.feito - naFila(p.id, k) })).filter((x) => x.falta > 0));
  }
  function desenharForm() {
    const antes = $("#imp-destino").value;
    $("#imp-destino").innerHTML = `<option value="">Nenhum, é avulsa</option>` + pendentes().map((x) =>
      `<option value="${esc(x.p.id)}|${x.k}">${esc(x.p.id)}: ${x.falta} × ${esc(x.i.nome)}${x.i.cor ? ` (${esc(x.i.cor)})` : ""}${x.p.cliente ? `, ${esc(x.p.cliente)}` : ""}</option>`).join("");
    if ([...$("#imp-destino").options].some((o) => o.value === antes)) $("#imp-destino").value = antes;
    desenharRepetir();
  }
  const destino = () => {
    const [id, k] = $("#imp-destino").value.split("|");
    return pendentes().find((x) => x.p.id === id && x.k === Number(k));
  };
  // Peça que já foi impressa: dá para usar o mesmo arquivo. Medida personalizada e chaveiro com nome precisam de arquivo próprio.
  const anterior = (x) => x?.i.id && !x.i.medida && !window.HPR_CHAVEIRO3D?.ehChaveiro(x.i) && fila.find((i) => i.peca_id === x.i.id && i.status === "concluida" && i.fatiado && !i.info?.personalizada);
  function desenharRepetir() {
    const x = destino(), ja = anterior(x);
    $("#imp-repetir-campo").hidden = !ja;
    $("#imp-repetir").checked = !!ja;
    if (ja) $("#imp-repetir-texto").textContent = `Usar o arquivo da última vez: ${ja.nome}`;
    $("#imp-arquivo-campo").hidden = !!ja;
  }

  function desenhar() {
    $(`#imp-modo input[value="${modo}"]`).checked = true;
    desenharSituacao();
    desenharForm();
  }

  // ---------- Colocar na fila ----------
  // Também usada por outras telas (o gerador de chaveiro, por exemplo)
  async function adicionar({ arquivo, nome, pedidoId = null, item = null, pecaId = null, pecaNome = null, cor = null, quantidade = 1, personalizada = false }) {
    const extensao = (String(nome || arquivo?.name || "").match(/\.(3mf|stl)$/i) || [])[1]?.toLowerCase();
    if (!arquivo || !extensao) throw new Error("mande um arquivo .3mf ou .stl");
    if (arquivo.size > MAX_ARQUIVO) throw new Error("o arquivo passa de 50 MB, o limite do armazenamento");
    const mesas = extensao === "3mf" ? await window.HPR_3MF.mesasFatiadas(arquivo).catch(() => { throw new Error("não consegui abrir o arquivo. Ele parece estar corrompido"); }) : [];
    // Guarda o nome do item para não marcar a peça errada se o pedido mudar depois
    pecaNome ||= H.lista(estado.pedidos.find((p) => p.id === pedidoId))[item]?.nome || null;
    const id = crypto.randomUUID();
    const caminho = `original/${id}.${extensao}`;
    const envio = await db.storage.from("impressao").upload(caminho, arquivo, { contentType: "application/octet-stream" });
    if (envio.error) throw /bucket/i.test(envio.error.message) ? new Error("as tabelas ainda não foram criadas. Rode o docs/supabase.sql no SQL Editor do Supabase") : envio.error;
    const { data, error } = await db.from("impressoes").insert({
      id, nome: String(nome || arquivo.name).slice(-160), pedido_id: pedidoId, item, peca_id: pecaId, peca_nome: pecaNome, cor: cor || null,
      quantidade: Math.min(999, Math.max(1, Number(quantidade) || 1)), arquivo: caminho,
      ...(mesas.length ? { status: "pronta", fatiado: caminho, mesa: mesas[0].indice } : { status: "nova" }),
      info: { ...(mesas.length ? { mesas } : {}), ...(personalizada ? { personalizada: true } : {}) },
    }).select().single();
    if (error) {
      await db.storage.from("impressao").remove([caminho]);
      throw error;
    }
    fila.unshift(data);
    if (visivel()) desenhar();
    return data;
  }
  // Lê a fila de novo e pergunta se outra pessoa já colocou essas peças
  async function podeColocar(pedidoId, k, quantidade) {
    if (!pedidoId) return true;
    await carregar().catch((e) => { throw new Error(erroLegivel(e)); });
    const i = H.lista(estado.pedidos.find((p) => p.id === pedidoId))[k];
    const jaTem = naFila(pedidoId, k);
    if (!i || !jaTem || i.feito + jaTem + quantidade <= i.qtd) return true;
    return confirm(`Já ${jaTem > 1 ? `estão na fila ${jaTem} peças` : "está na fila 1 peça"} de ${i.nome} do pedido ${pedidoId}. Com mais ${quantidade}, vai sobrar. Colocar mesmo assim?`);
  }
  async function repetir(imp, campos = {}) {
    const copia = (({ nome, pedido_id, item, peca_id, peca_nome, cor, quantidade, arquivo, fatiado, info, mesa, mapa }) => ({ nome, pedido_id, item, peca_id, peca_nome, cor, quantidade, arquivo, fatiado, info, mesa, mapa }))(imp);
    const { data, error } = await db.from("impressoes").insert({ ...copia, ...campos, status: imp.fatiado ? "pronta" : "nova" }).select().single();
    if (error) throw error;
    fila.unshift(data);
  }

  $("#imp-destino").addEventListener("change", () => {
    $("#imp-qtd").value = destino()?.falta || 1;
    desenharRepetir();
  });
  $("#imp-repetir").addEventListener("change", (e) => ($("#imp-arquivo-campo").hidden = e.target.checked));
  $("#imp-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const x = destino(), ja = $("#imp-repetir").checked && anterior(x);
    const arquivo = $("#imp-arquivo").files[0];
    if (!ja && !arquivo) { avisar("Escolha o arquivo 3MF ou STL.", true); return; }
    const dados = { pedidoId: x?.p.id || null, item: x ? x.k : null, pecaId: x?.i.id || null, pecaNome: x?.i.nome || null, cor: x?.i.cor || null, quantidade: Number($("#imp-qtd").value) || 1 };
    const b = $("#imp-enviar");
    b.disabled = true; b.textContent = "Enviando…";
    try {
      if (!(await podeColocar(dados.pedidoId, dados.item, dados.quantidade))) { desenhar(); return; }
      if (ja) await repetir(ja, { pedido_id: dados.pedidoId, item: dados.item, cor: dados.cor, quantidade: dados.quantidade, mapa: {} });
      else await adicionar({ ...dados, arquivo, nome: arquivo.name, personalizada: !!x?.i.medida });
      $("#imp-arquivo").value = "";
      desenhar();
      avisar("Está na fila.");
    } catch (err) { avisar("Não consegui colocar na fila: " + erroLegivel(err), true, 8000); }
    finally { b.disabled = false; b.textContent = "Colocar na fila"; }
  });

  // ---------- Botões da fila ----------
  // Toma a impressão para si. false = outra pessoa (ou outro clique) já tinha resolvido
  async function resolver(imp) {
    const { data, error } = await db.from("impressoes").update({ resolvida: true }).eq("id", imp.id).eq("resolvida", false).in("status", FIM).select();
    if (error) throw error;
    imp.resolvida = true;
    return !!data?.length;
  }
  const reabrir = (imp) => mudar(imp, FIM, { resolvida: false });
  async function marcarProntas(imp) {
    if (!imp.pedido_id) return;
    await Ped.carregar(); // parte da contagem de agora, não da que estava na tela
    const p = estado.pedidos.find((x) => x.id === imp.pedido_id);
    const it = p && H.lista(p)[imp.item];
    if (!it || (imp.peca_id && it.id !== imp.peca_id) || (imp.peca_nome && it.nome !== imp.peca_nome) || (imp.cor && it.cor !== imp.cor)) {
      const mensagem = `O pedido ${imp.pedido_id} mudou. Marque as peças prontas nele.`;
      await mudar(imp, FIM, { mensagem });
      avisar(mensagem, true, 7000);
      return;
    }
    if (!(await Ped.mudarProducao(p.id, imp.item, imp.quantidade))) throw new Error("as peças não foram marcadas no pedido. Tente de novo");
  }
  const ACOES = {
    liberar: abrirDialogo,
    abrir: (imp) => mudar(imp, ["pronta"], { status: "abrir", mensagem: null }),
    voltar: (imp) => mudar(imp, ["abrir", "liberada"], { status: "pronta" }),
    parar: async (imp) => {
      if (confirm(`Parar a impressão de ${imp.nome}? Não dá para continuar depois.`)) await mudar(imp, ["enviando", "imprimindo"], { status: "cancelando" });
    },
    feita: (imp) => mudar(imp, ["nova", "pronta"], { status: "concluida", progresso: 100, mensagem: null }),
    certo: async (imp) => {
      // Marca primeiro como conferida: dois cliques não contam as peças duas vezes
      if (!(await resolver(imp))) return;
      try { await marcarProntas(imp); }
      catch (e) { await reabrir(imp); throw e; }
    },
    errado: (imp) => mudar(imp, ["concluida"], { status: "falhou", mensagem: "Saiu com defeito." }),
    arquivar: (imp) => mudar(imp, FIM, { resolvida: true }),
    repetir: async (imp) => {
      if (imp.resolvida) return repetir(imp); // cópia de uma antiga
      if (!(await resolver(imp))) throw new Error("outra pessoa já resolveu essa impressão");
      try { await repetir(imp); }
      catch (e) { await reabrir(imp); throw e; }
    },
    tirar: async (imp) => { if (confirm(`Tirar ${imp.nome} da fila?`)) await mudar(imp, ["nova", "pronta"], { status: "cancelada", resolvida: true }); },
    baixar: async (imp) => {
      const caminho = imp.fatiado || imp.arquivo;
      const base = imp.nome.replace(/(\.gcode)?\.(3mf|stl)$/i, "");
      const { data, error } = await db.storage.from("impressao").createSignedUrl(caminho, 300, { download: imp.fatiado ? `${base}.gcode.3mf` : imp.nome });
      if (error) throw error;
      location.assign(data.signedUrl);
    },
  };
  $("#imp-fila").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-imp]");
    const imp = b && fila.find((i) => i.id === b.dataset.id);
    if (!imp) return;
    b.disabled = true;
    try { await ACOES[b.dataset.imp](imp); }
    catch (err) { avisar("Não deu certo: " + erroLegivel(err), true, 8000); await carregar().catch(() => {}); }
    filaDesenhada = "";
    desenhar();
  });

  // ---------- Liberar: a pessoa confere a mesa e o filamento ----------
  const dlg = $("#imp-dialogo");
  const distancia = (a, b) => {
    const n = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const [x, y] = [n(a), n(b)];
    return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
  };
  function desenharFilamentos() {
    const m = mesaDe(liberando, Number($("#imp-mesa").value));
    const lugares = situacao.lugares || [];
    $("#imp-filamentos").innerHTML = (m?.filamentos || []).map((f) => {
      const servem = lugares.filter((l) => (l.lugar !== CARRETEL_EXTERNO || m.filamentos.length === 1) && l.tipo && material(l.tipo) === material(f.tipo));
      const salvo = liberando.mapa?.[f.id];
      // Sugere o mesmo de antes ou o de cor parecida; se nada parece, a pessoa escolhe
      const parecido = servem.filter((l) => l.cor && /^#[0-9a-f]{6}/i.test(f.cor)).map((l) => ({ l, d: distancia(l.cor, f.cor) })).sort((a, b) => a.d - b.d)[0];
      const sugerido = servem.find((l) => l.lugar === salvo)?.lugar ?? (parecido?.d < 60 ? parecido.l.lugar : null);
      return `<label class="campo"><span>${bolinha(f.cor)}Filamento ${esc(f.id)} do arquivo${f.tipo ? `, ${esc(f.tipo)}` : ""}</span>
        <select data-filamento="${esc(f.id)}"><option value="">${servem.length ? "Escolha de onde sai" : `Nenhum ${esc(f.tipo)} na impressora`}</option>${servem.map((l) => `<option value="${esc(l.lugar)}" ${l.lugar === sugerido ? "selected" : ""}>${esc(l.nome)}: ${esc(l.tipo)} ${esc(l.cor)}</option>`).join("")}</select></label>`;
    }).join("") || `<p class="dica erro">O arquivo não diz qual filamento usa. Fatie de novo no Bambu Studio.</p>`;
    conferirDialogo();
  }
  function conferirDialogo() {
    const escolhas = [...dlg.querySelectorAll("[data-filamento]")];
    $("#imp-dialogo-imprimir").disabled = !($("#imp-mesa-vazia").checked && escolhas.length && escolhas.every((s) => s.value !== ""));
  }
  function abrirDialogo(imp) {
    if (situacao.estado !== "livre") { avisar("A impressora está ocupada. Espere ela terminar.", true); return; }
    liberando = imp;
    const mesas = imp.info?.mesas || [];
    $("#imp-dialogo-titulo").textContent = `Imprimir ${imp.nome}`;
    $("#imp-dialogo-resumo").textContent = conta(imp);
    $("#imp-mesa-campo").hidden = mesas.length < 2;
    $("#imp-mesa").innerHTML = mesas.map((m) => `<option value="${esc(m.indice)}" ${m.indice === imp.mesa ? "selected" : ""}>Mesa ${esc(m.indice)}</option>`).join("");
    $("#imp-mesa-vazia").checked = false;
    desenharFilamentos();
    dlg.showModal();
  }
  $("#imp-mesa").addEventListener("change", () => {
    $("#imp-dialogo-resumo").textContent = conta({ ...liberando, mesa: Number($("#imp-mesa").value) });
    desenharFilamentos();
  });
  dlg.addEventListener("change", conferirDialogo);
  $("#imp-dialogo-fechar").addEventListener("click", () => dlg.close());
  $("#imp-dialogo-imprimir").addEventListener("click", async () => {
    const b = $("#imp-dialogo-imprimir");
    b.disabled = true;
    const mapa = Object.fromEntries([...dlg.querySelectorAll("[data-filamento]")].map((s) => [s.dataset.filamento, Number(s.value)]));
    try {
      await mudar(liberando, ["pronta"], { status: "liberada", mesa: Number($("#imp-mesa").value), mapa, mensagem: null });
      dlg.close();
      avisar("Liberada. A impressora começa em alguns segundos.");
    } catch (e) { avisar("Não consegui liberar: " + erroLegivel(e), true, 8000); }
    desenhar();
  });

  // ---------- Modo ----------
  $("#imp-modo").addEventListener("change", async (e) => {
    const novo = e.target.value, antes = modo;
    if (novo === "direto" && !confirm("Para imprimir direto pelo site, a A1 precisa estar em modo desenvolvedor, e o Bambu Handy para de funcionar com ela enquanto isso. Trocar?")) { desenhar(); return; }
    modo = novo;
    desenhar();
    try {
      await gravarAjuste("impressora", { modo });
      avisar(modo === "direto" ? "Agora a oficina imprime direto. Confira se a A1 está em modo desenvolvedor." : "Agora a oficina abre os arquivos no Bambu Studio. Desligue o modo desenvolvedor na A1 para usar o Bambu Handy.", false, 7000);
    } catch (err) {
      modo = antes;
      desenhar();
      avisar("Não consegui salvar: " + erroLegivel(err), true, 7000);
    }
  });

  O.ganchos.impressora = async () => {
    filaDesenhada = "";
    try {
      await Promise.all([carregar(), Ped.carregar()]);
      Ped.ouvirMudancas();
      ouvir();
      desenhar();
    } catch (e) {
      $("#imp-situacao").innerHTML = `<h2 class="titulo-painel">Não consegui abrir a fila</h2><p>${esc(erroLegivel(e))}.</p><button class="botao botao-contorno" type="button" data-aba-ir="impressora">Tentar de novo</button>`;
      $("#imp-fila").innerHTML = "";
      if (/tabelas/.test(erroLegivel(e))) $("#imp-guia").open = true;
    }
  };
  O.ganchos.sair = ((antigo) => () => {
    if (canal) { db.removeChannel(canal); canal = null; }
    clearInterval(relogio); relogio = null;
    fila = []; situacao = null;
    antigo?.();
  })(O.ganchos.sair);
  O.impressora = { adicionar, podeColocar };
})();
