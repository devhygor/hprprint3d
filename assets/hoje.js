// Oficina > Hoje: o que responder, imprimir, postar e acompanhar, mais a fila da impressora por cor.
(function () {
  const O = window.Oficina;
  const P = window.Precificador;
  const H = window.HPR_ITENS;
  const { estado, $, esc, erroLegivel } = O;
  const Ped = O.pedidos;

  const COLUNAS = [
    { nome: "Responder", status: ["novo", "orcamento"], vazio: "Nenhum pedido esperando resposta." },
    { nome: "Imprimir", status: ["aprovado", "imprimindo"], vazio: "Nada na fila de impressão." },
    { nome: "Embalar e postar", status: ["pronto"], vazio: "Nada pronto para postar." },
    { nome: "A caminho", status: ["enviado"], vazio: "Nenhum pacote a caminho." },
  ];
  const MAX_POR_COLUNA = 8;
  const CORES_CANAL = { "Site": "var(--canal-site)", "Mercado Livre": "#ffd100", "Shopee": "#ee4d2d", "WhatsApp": "#1f8f5a", "Instagram": "#c13584" };
  const FORA_DO_SITE = ["Mercado Livre", "Shopee"]; // a etiqueta desses sai no painel do canal
  let canal = ""; // filtro; vazio = todos

  const canalDe = (p) => p.canal || (p.origem === "site" ? "Site" : "Outro");
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const pecaDe = (id) => estado.pecas.find((x) => x.id === id);
  // Pedido antigo ou registrado à mão pode não ter itens: vira um item só, com o que se sabe
  const itensDe = (p) => {
    const its = H.lista(p);
    return its.length ? its : [{ id: p.pecaId, nome: p.peca || "Pedido sem descrição", qtd: Math.max(1, P.num(p.quantidade, 1)), cor: p.cor || "", feito: 0 }];
  };
  const porEntrega = (a, b) => (a.entrega || "9999").localeCompare(b.entrega || "9999") || String(a.criadoEm).localeCompare(b.criadoEm);

  function prazoDe(p, hoje) {
    if (p.status === "enviado") return { texto: p.rastreio ? "Postado" : "Postado, sem rastreio" };
    if (!p.entrega) return { texto: p.prazo ? `Pediu para ${p.prazo}` : "Sem data combinada" };
    const dia = p.entrega.split("-").reverse().slice(0, 2).join("/");
    if (p.externo) {
      if (p.entrega < hoje) return { texto: `Atrasado, postar até ${dia}`, urgente: true };
      return p.entrega === hoje ? { texto: "Postar hoje", urgente: true } : { texto: `Postar até ${dia}` };
    }
    if (p.entrega < hoje) return { texto: `Atrasado, era ${dia}`, urgente: true };
    if (p.entrega === hoje) return { texto: "Entregar hoje", urgente: true };
    return { texto: `Entrega ${dia}` };
  }

  function acaoDe(p) {
    const id = esc(p.id);
    const abrir = (texto, foco = "") => `<button class="botao botao-contorno botao-pequeno" type="button" data-hoje-abrir="${id}" data-foco="${foco}">${texto}</button>`;
    if (p.status === "novo") return abrir("Fazer orçamento");
    if (p.status === "orcamento") return abrir("Ver orçamento");
    if (["aprovado", "imprimindo"].includes(p.status)) {
      const its = H.lista(p);
      const k = its.findIndex((i) => i.feito < i.qtd);
      if (k < 0) return abrir("Abrir pedido");
      const texto = its.length > 1 ? `Mais 1 pronta: ${esc(its[k].nome)}` : its[k].qtd > 1 ? "Marcar mais 1 pronta" : "Marcar pronta";
      return `<button class="botao botao-contorno botao-pequeno" type="button" data-hoje-pronta="${id}|${k}">${texto}</button>`;
    }
    if (p.status === "pronto" && /^https:\/\/www\.mercadolivre\.com\.br\//.test(p.externo?.link || ""))
      return `<a class="botao botao-contorno botao-pequeno" href="${esc(p.externo.link)}" target="_blank" rel="noopener">Etiqueta no Mercado Livre</a>`;
    if (p.status === "pronto") return FORA_DO_SITE.includes(p.canal) || p.etiqueta?.gerada ? abrir("Marcar como postado", "o-rastreio") : abrir("Fazer a etiqueta", "o-gerar-etiqueta");
    const link = Ped.linkRastreio(p);
    return link ? `<a class="botao botao-contorno botao-pequeno" href="${esc(link)}" target="_blank" rel="noopener">Ver rastreio</a>` : abrir("Colocar rastreio", "o-rastreio");
  }

  // Chaveiros com nome que ainda faltam imprimir: o arquivo sai pronto daqui
  function arquivosDe(p) {
    if (!["aprovado", "imprimindo"].includes(p.status)) return "";
    const its = H.lista(p).map((i, k) => [i, k]).filter(([i]) => i.personalizacao && i.feito < i.qtd);
    return its.slice(0, 3).map(([i, k]) => Ped.botoesChaveiro(i, k, p.id, { rotulo: its.length > 1 ? `Baixar 3MF: ${i.personalizacao.nome}` : "Baixar 3MF" })).join("");
  }

  function cartao(p, hoje) {
    const its = itensDe(p);
    const foto = its.map((i) => i.foto || pecaDe(i.id)?.foto).find(Boolean);
    const g = H.progresso(H.lista(p));
    const prazo = prazoDe(p, hoje);
    const c = canalDe(p);
    return `<article class="hoje-cartao">
      <button class="hoje-abre" type="button" data-hoje-abrir="${esc(p.id)}">
        ${foto ? `<img src="${esc(H.miniatura(foto))}" alt="" loading="lazy">` : `<span class="sem-foto" aria-hidden="true"></span>`}
        <span class="hoje-titulo"><b>${its.map((i) => esc(i.nome) + (i.qtd > 1 ? ` × ${i.qtd}` : "")).join(" + ")}</b><small>${esc(p.cliente || "Cliente sem nome")}</small></span>
      </button>
      <p class="hoje-info">
        <span class="hoje-canal"><i style="--cor:${CORES_CANAL[c] || "#8b84b3"}"></i>${esc(c)}</span>
        <span class="${prazo.urgente ? "atrasado" : ""}">${esc(p.status === "orcamento" ? "Esperando o cliente" : prazo.texto)}</span>
      </p>
      ${p.externo?.problema ? `<p class="hoje-problema">${esc(p.externo.problema)}</p>` : ""}
      ${["aprovado", "imprimindo"].includes(p.status) && g.total ? `<div class="hoje-progresso"><span class="barra-prod" role="progressbar" aria-label="Peças prontas" aria-valuemin="0" aria-valuemax="${g.total}" aria-valuenow="${g.feitas}"><i style="width:${g.pct}%"></i></span><b>${g.feitas} de ${g.total}</b></div>` : ""}
      ${arquivosDe(p)}
      ${acaoDe(p)}
    </article>`;
  }

  function resumo(abertos, hoje) {
    const aFazer = abertos.filter((p) => !["enviado", "orcamento"].includes(p.status));
    const n = (f) => aFazer.filter(f).length;
    const atrasados = n((p) => p.entrega && p.entrega < hoje);
    const paraHoje = n((p) => p.entrega === hoje);
    const novos = n((p) => p.status === "novo");
    const prontos = n((p) => p.status === "pronto");
    const partes = [
      atrasados && `<b>${plural(atrasados, "pedido atrasado", "pedidos atrasados")}</b>`,
      paraHoje && `<b>${plural(paraHoje, "pedido para hoje", "pedidos para hoje")}</b>`,
      novos && plural(novos, "pedido esperando resposta", "pedidos esperando resposta"),
      prontos && plural(prontos, "pronto para postar", "prontos para postar"),
    ].filter(Boolean);
    const urgente = aFazer.filter((p) => p.entrega && p.entrega <= hoje).sort(porEntrega)[0];
    $("#hoje-resumo").classList.toggle("urgente", atrasados > 0);
    $("#hoje-resumo").innerHTML = partes.length
      ? `<p>${partes.join(", ").replace(/, ([^,]*)$/, " e $1")}.</p>${urgente ? `<button class="botao botao-principal" type="button" data-hoje-abrir="${esc(urgente.id)}">Abrir o mais urgente</button>` : ""}`
      : `<p>Tudo em dia. Nenhum pedido precisa de vocês agora.</p>`;
  }

  // O que falta imprimir, junto por cor: dá para aproveitar o mesmo filamento
  function fila(lista) {
    const grupos = new Map();
    for (const p of lista.filter((x) => ["aprovado", "imprimindo"].includes(x.status)).sort(porEntrega)) {
      for (const i of itensDe(p)) {
        const falta = i.qtd - i.feito;
        if (falta <= 0) continue;
        const nomeCor = i.cor || "Cor não informada";
        const g = grupos.get(nomeCor.toLowerCase()) || { cor: nomeCor, hex: "", pecas: new Map(), gramas: 0, horas: 0, semDados: false };
        const peca = pecaDe(i.id);
        g.hex ||= peca?.cores?.find((c) => c.nome.toLowerCase() === nomeCor.toLowerCase())?.hex || "";
        g.pecas.set(i.nome, (g.pecas.get(i.nome) || 0) + falta);
        const porVez = Math.max(1, P.num(peca?.pecasPorImpressao, 1));
        const gramas = P.num(peca?.gramas) / porVez, horas = (P.num(peca?.horas) + P.num(peca?.minutos) / 60) / porVez;
        if (!(gramas > 0) || i.medida) g.semDados = true;
        g.gramas += gramas * falta;
        g.horas += horas * falta;
        grupos.set(nomeCor.toLowerCase(), g);
      }
    }
    $("#hoje-fila-bloco").hidden = !grupos.size;
    $("#hoje-fila").innerHTML = [...grupos.values()].map((g) => {
      const tempo = g.horas >= 1 ? `${Math.round(g.horas)} h` : g.horas > 0 ? `${Math.round(g.horas * 60)} min` : "";
      const conta = [g.gramas > 0 && `${Math.round(g.gramas).toLocaleString("pt-BR")} g`, tempo].filter(Boolean).join(", ");
      return `<li>
        <span class="fila-cor"><i class="${g.hex ? "" : "sem-cor"}" style="--cor:${/^#[0-9a-f]{3,8}$/i.test(g.hex) ? g.hex : "transparent"}"></i>${esc(g.cor)}</span>
        <span class="fila-pecas">${[...g.pecas].map(([nome, n]) => `${n} × ${esc(nome)}`).join(", ")}</span>
        <span class="fila-conta">${conta ? `${g.semDados ? "pelo menos " : "cerca de "}${conta}` : "sem peso cadastrado"}</span>
      </li>`;
    }).join("");
  }

  function desenhar() {
    const hoje = Ped.hojeLocal();
    const abertos = estado.pedidos.filter((p) => COLUNAS.some((c) => c.status.includes(p.status)));
    const canais = [...new Set(abertos.map(canalDe))].sort();
    if (canal && !canais.includes(canal)) canal = "";
    const lista = canal ? abertos.filter((p) => canalDe(p) === canal) : abertos;

    resumo(abertos, hoje);
    $("#hoje-canais").hidden = canais.length < 2;
    $("#hoje-canais").innerHTML = ["", ...canais].map((c) => `<button class="filtro" type="button" data-hoje-canal="${esc(c)}" aria-pressed="${c === canal}">${esc(c || "Todos os canais")}</button>`).join("");
    $("#hoje-colunas").innerHTML = COLUNAS.map((col) => {
      const ps = lista.filter((p) => col.status.includes(p.status))
        .sort((a, b) => (a.status === "orcamento") - (b.status === "orcamento") || porEntrega(a, b));
      const resto = ps.length - MAX_POR_COLUNA;
      return `<section class="hoje-coluna">
        <h2>${col.nome} <span>${ps.length}</span></h2>
        ${ps.slice(0, MAX_POR_COLUNA).map((p) => cartao(p, hoje)).join("") || `<p class="hoje-vazio">${col.vazio}</p>`}
        ${resto > 0 ? `<button class="botao-link-inline" type="button" data-aba-ir="pedidos">Ver mais ${resto} em Pedidos</button>` : ""}
      </section>`;
    }).join("");
    fila(lista);
  }

  async function abrirHoje() {
    // Mostra na hora o que já está carregado e atualiza em seguida
    if (estado.pedidos?.length) desenhar();
    else $("#hoje-resumo").innerHTML = `<p>Carregando os pedidos…</p>`;
    try {
      await Ped.carregar();
      Ped.ouvirMudancas();
      desenhar();
      O.ml?.emDia();
    } catch (e) {
      $("#hoje-resumo").classList.add("urgente");
      $("#hoje-resumo").innerHTML = `<p>Não consegui carregar os pedidos: ${esc(erroLegivel(e))}.</p><button class="botao botao-contorno" type="button" data-aba-ir="hoje">Tentar de novo</button>`;
    }
  }

  $("#hoje-novo-pedido").addEventListener("click", () => Ped.abrir(null));
  $("#tela-hoje").addEventListener("click", async (e) => {
    const filtro = e.target.closest("[data-hoje-canal]");
    if (filtro) {
      canal = filtro.dataset.hojeCanal;
      desenhar();
      $("#hoje-canais [aria-pressed='true']")?.focus();
      return;
    }
    const pronta = e.target.closest("[data-hoje-pronta]");
    if (pronta) {
      const corte = pronta.dataset.hojePronta.lastIndexOf("|");
      Ped.mudarProducao(pronta.dataset.hojePronta.slice(0, corte), Number(pronta.dataset.hojePronta.slice(corte + 1)), 1);
      return;
    }
    const abrir = e.target.closest("[data-hoje-abrir]");
    if (!abrir) return;
    Ped.abrir(abrir.dataset.hojeAbrir);
    const foco = abrir.dataset.foco && document.getElementById(abrir.dataset.foco);
    if (foco) { foco.scrollIntoView({ block: "center" }); foco.focus({ preventScroll: true }); }
  });

  O.desenharHoje = desenhar;
  O.ganchos.hoje = abrirHoje;
})();
