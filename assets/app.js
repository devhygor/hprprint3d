// Vitrine pública: lê data/site.json e data/catalogo.json e monta a grade de peças.
(function () {
  const CORES = ["var(--coral)", "var(--sol)", "var(--menta)", "var(--lilas)"];
  const grade = document.getElementById("grade");
  const filtros = document.getElementById("filtros");
  let site = {};
  let natalAtivo = false; // faixa de Natal no ar (ver mostrarNatal)
  let pecas = [];
  let filtroAtual = "Todas";
  let busca = "";

  const brl = (v) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function linkPedido(nomePeca) {
    const msg = (site.mensagemPedido || "Oi! Vi no site e quero saber sobre: ") + (nomePeca || "uma peça personalizada");
    const numero = String(site.whatsapp || "").replace(/\D/g, "");
    if (numero) return `https://wa.me/${numero}?text=${encodeURIComponent(msg)}`;
    return site.instagram || "https://www.instagram.com/hprprint3d/";
  }

  // Uma peça pode ter várias categorias, separadas por vírgula no campo "categoria"
  const catsDe = (p) => {
    const vistas = new Set();
    const lista = String(p.categoria || "").split(",").map((c) => c.trim()).filter((c) => c && !vistas.has(c.toLowerCase()) && vistas.add(c.toLowerCase()));
    return lista.length ? lista : ["Outros"];
  };
  // Filtros em ordem de quantidade de peças; na época de Natal, "Natal" vem primeiro
  const ehNatal = (c) => /^natal$/i.test(c);
  const todasCats = () => {
    const conta = new Map();
    pecas.flatMap(catsDe).forEach((c) => conta.set(c, (conta.get(c) || 0) + 1));
    return [...conta.keys()].sort((a, b) => (natalAtivo && ehNatal(b)) - (natalAtivo && ehNatal(a)) || conta.get(b) - conta.get(a));
  };
  function corDaCategoria(cat) {
    return CORES[Math.max(0, todasCats().indexOf(cat)) % CORES.length];
  }
  const categoriasHtml = (p) => { const ordem = todasCats(); return `<span class="peca-categorias">${catsDe(p).sort((a, b) => ordem.indexOf(a) - ordem.indexOf(b)).map((c) => `<span class="peca-categoria" style="--cor:${corDaCategoria(c)}">${esc(c)}</span>`).join("")}</span>`; };

  function desenharFiltros() {
    const cats = ["Todas", ...todasCats()];
    if (cats.length <= 2) { filtros.innerHTML = ""; return; }
    filtros.innerHTML = cats
      .map((c) => `<button class="filtro${natalAtivo && ehNatal(c) ? " filtro-natal" : ""}" type="button" aria-pressed="${c === filtroAtual}" data-cat="${esc(c)}">${esc(c)}</button>`)
      .join("");
  }

  const amostraCor = (hex) => (hex === "transparente"
    ? "background:repeating-conic-gradient(#d9d2ff 0 25%, #fff 0 50%) 0 0/8px 8px"
    : `background:${/^#[0-9a-f]{3,8}$/i.test(hex) ? hex : "#999"}`);
  const fmt = (n) => Number(n).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
  // Busca sem diferenciar acento nem maiúscula: cada palavra precisa aparecer no nome, na categoria ou na descrição
  const semAcento = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const achou = (p) => {
    const texto = semAcento([p.nome, p.categoria, p.descricao, p.caracteristicas?.material].join(" "));
    return semAcento(busca).split(/\s+/).filter(Boolean).every((x) => texto.includes(x));
  };
  function desenharGrade(semEntrada) {
    const lista = pecas.filter((p) => (filtroAtual === "Todas" || catsDe(p).includes(filtroAtual)) && achou(p));
    const resultado = document.getElementById("busca-resultado");
    resultado.hidden = !busca;
    resultado.textContent = busca ? (lista.length ? `${lista.length} ${lista.length > 1 ? "peças" : "peça"} para “${busca}”` : `Nenhuma peça para “${busca}”`) : "";
    if (!lista.length && pecas.length) {
      grade.innerHTML = `<div class="vazio"><strong>Não achamos essa peça</strong>Mas dá para fazer sob encomenda: conte a sua ideia que a gente responde com valor e prazo.<a class="botao botao-principal" href="#pedido">Contar minha ideia</a></div>`;
      return;
    }
    if (!lista.length) {
      grade.innerHTML = `<div class="vazio" style="grid-column:1/-1"><strong>As peças estão na impressora</strong>Enquanto o catálogo não fica pronto, veja as novidades no nosso Instagram ou peça um orçamento.<br><br><a class="botao botao-principal" href="#pedido">Pedir orçamento</a></div>`;
      return;
    }
    grade.innerHTML = lista
      .map((p) => {
        const foto = p.foto
          ? `<img src="${esc(H.miniatura(p.foto))}" alt="${esc(p.nome)}" loading="lazy" decoding="async">`
          : `<span class="sem-foto">Foto em breve</span>`;
        const preco = p.preco ? `<span class="preco"><small>a partir de</small>${brl(Number(p.preco))}</span>` : `<span class="preco"><small>valor</small>Sob consulta</span>`;
        return `<article class="peca${semEntrada ? " visto" : ""}" data-peca="${esc(p.id)}">
          <a class="peca-foto" href="#peca-${encodeURIComponent(p.id)}" data-detalhe="${esc(p.id)}" aria-label="Ver detalhes de ${esc(p.nome)}">${foto}${p.fotos.length > 1 ? `<span class="peca-qtd-fotos" aria-label="${p.fotos.length} fotos">${p.fotos.length} fotos</span>` : ""}<span class="peca-ver" aria-hidden="true">Ver detalhes</span></a>
          <div class="peca-corpo">
            ${categoriasHtml(p)}
            <h3><a href="#peca-${encodeURIComponent(p.id)}" data-detalhe="${esc(p.id)}">${esc(p.nome)}</a></h3>
            ${(() => {
              const c = p.caracteristicas || {};
              const medidas = [c.largura, c.altura, c.profundidade].filter((x) => Number(x) > 0);
              return medidas.length ? `<p class="peca-carac">${medidas.map(fmt).join(" × ")} cm</p>` : "";
            })()}
            ${(p.cores || []).length ? `<div class="peca-cores" aria-label="Cores disponíveis: ${esc(p.cores.map((c) => c.nome).join(", "))}">
              ${p.cores.slice(0, 10).map((c) => `<span class="peca-cor" style="${amostraCor(c.hex)}" title="${esc(c.nome)}"></span>`).join("")}
              ${p.cores.length > 10 ? `<span class="peca-cores-mais">+${p.cores.length - 10}</span>` : ""}
              ${p.caracteristicas?.outrasCores ? `<span class="peca-cores-mais">e outras sob encomenda</span>` : ""}
            </div>` : ""}
            <div class="peca-rodape">
              ${preco}
              ${p === pecaChaveiro()
                ? `<a class="botao botao-principal botao-pequeno" href="#chaveiro">Personalizar</a>`
                : `<button type="button" class="botao botao-principal botao-pequeno" data-add="${esc(p.id)}" aria-label="Adicionar ${esc(p.nome)} ao carrinho">Adicionar</button>`}
            </div>
          </div>
        </article>`;
      })
      .join("");
  }

  let esperaBusca;
  function buscar(texto) {
    const nova = texto.trim().slice(0, 60);
    if (nova === busca) return;
    busca = nova;
    if (busca) filtroAtual = "Todas";
    desenharFiltros();
    desenharGrade(true);
    // Quem busca lá do meio da página é levado até os resultados
    const topo = document.getElementById("pecas").getBoundingClientRect().top;
    if (busca && (topo < 0 || topo > innerHeight * 0.6)) document.getElementById("pecas").scrollIntoView();
  }
  const campoBusca = document.getElementById("busca-texto");
  campoBusca.addEventListener("input", () => { clearTimeout(esperaBusca); esperaBusca = setTimeout(() => buscar(campoBusca.value), 180); });
  document.getElementById("busca").addEventListener("submit", (e) => {
    e.preventDefault();
    clearTimeout(esperaBusca);
    buscar(campoBusca.value);
    document.getElementById("pecas").scrollIntoView();
    campoBusca.blur();
  });

  // Abertura: até três peças de verdade, com foto
  function desenharAbertura() {
    const caixa = document.getElementById("heroi-fotos");
    const comFoto = pecas.filter((p) => p.foto).slice(0, 3);
    caixa.dataset.n = comFoto.length;
    caixa.innerHTML = comFoto.length
      ? comFoto.map((p, i) => `<a href="#peca-${encodeURIComponent(p.id)}" data-detalhe="${esc(p.id)}" aria-label="Ver ${esc(p.nome)}"><img src="${esc(i ? H.miniatura(p.foto) : p.foto)}" alt="${esc(p.nome)}" ${i ? "" : `fetchpriority="high"`}><span aria-hidden="true">${esc(p.nome)}</span></a>`).join("")
      : `<img class="heroi-logo" src="img/logo.webp" width="512" height="512" alt="Logo da HPR Print 3D">`;
  }
  document.getElementById("heroi-fotos").addEventListener("click", (e) => {
    const d = e.target.closest("[data-detalhe]");
    if (d) { e.preventDefault(); abrirDetalhe(d.dataset.detalhe, true); }
  });

  grade.addEventListener("click", (e) => {
    const d = e.target.closest("[data-detalhe]");
    if (d) { e.preventDefault(); abrirDetalhe(d.dataset.detalhe, true); }
  });

  // ---------- Detalhes da peça ----------
  const dialogo = document.getElementById("detalhe-peca");
  let pecaAberta = null;
  let vezFretePeca = 0;
  // Frete dentro da página da peça. O CEP fica guardado neste aparelho e vale para as outras peças e para o pedido.
  async function freteDaPeca() {
    const p = pecaAberta;
    const campo = dialogo.querySelector('[name="cep-peca"]'), caixa = dialogo.querySelector(".df-resultado");
    const d = campo.value.replace(/\D/g, "");
    const vez = (vezFretePeca += 1);
    if (d.length !== 8) { caixa.innerHTML = `<p class="frete-aviso">Digite os 8 números do CEP.</p>`; return; }
    caixa.innerHTML = `<p class="frete-carregando">Calculando o frete…</p>`;
    let r;
    try {
      r = await F.simular({ sb, site, cep: d, peca: p, quantidade: 1, lista: null });
      r.producao = await F.diasProducao(sb, site, comPrazo([{ id: p.id, qtd: 1 }]));
    } catch {
      if (vez === vezFretePeca) caixa.innerHTML = `<p class="frete-aviso">Não encontramos esse CEP. Confira os números.</p>`;
      return;
    }
    guardarCep(d);
    if (vez !== vezFretePeca) return; // outra peça ou outro CEP no meio do caminho
    const local = `${r.endereco.cidade}/${r.endereco.uf}`;
    caixa.innerHTML = r.opcoes.length
      ? `<p class="frete-endereco">${esc(local)}</p>
        <ul class="df-opcoes">${r.opcoes.map((o) => `<li><span class="frete-nome">${esc(o.nome)}<small>${esc(F.prazoTotal(o, r.producao) || o.prazo)}</small></span><b class="frete-valor">${o.valor > 0 ? brl(o.valor) : "Grátis"}</b></li>`).join("")}</ul>
        <p class="frete-dica">${r.fonte === "real" ? "Valores dos Correios e transportadoras agora, para uma unidade." : "Valor estimado, para uma unidade."} No pedido o frete é somado para tudo junto.</p>`
      : `<p class="frete-endereco">${esc(local)}</p><p class="frete-aviso">Para esse endereço a gente calcula o frete junto com o orçamento, pelo WhatsApp.</p>`;
  }
  dialogo.addEventListener("submit", (e) => { if (e.target.matches("[data-frete-detalhe]")) { e.preventDefault(); freteDaPeca(); } });
  dialogo.addEventListener("input", (e) => {
    if (!e.target.matches('[name="cep-peca"]')) return;
    e.target.value = mascaraCep(e.target.value);
    if (e.target.value.length === 9) freteDaPeca();
    else { vezFretePeca += 1; dialogo.querySelector(".df-resultado").innerHTML = ""; }
  });

  function abrirDetalhe(id, mudarEndereco) {
    const p = pecas.find((x) => x.id === id);
    if (!p) return;
    const c = p.caracteristicas || {};
    const medidas = [["Largura", c.largura], ["Altura", c.altura], ["Profundidade", c.profundidade]].filter(([, v]) => Number(v) > 0);
    const linhas = [
      medidas.length && [c.kit?.length ? "Tamanho do kit" : "Tamanho", `${medidas.map(([, v]) => fmt(v)).join(" × ")} cm`, medidas.map(([n]) => n.toLowerCase()).join(" × ")],
      c.kit?.length > 0 && ["Contém", c.kit.map((k) => `${k.qtd > 1 ? k.qtd + "× " : ""}${k.nome || "peça"}`).join(", ")],
      Number(c.peso) > 0 && ["Peso", `${fmt(c.peso)} g`],
      c.material && ["Material", c.material],
      ...(c.extras || []).map((x) => [x.nome, x.valor || "Sim"]),
    ].filter(Boolean);
    const cores = p.cores || [];
    const ehChaveiro = p === pecaChaveiro();
    dialogo.querySelector(".detalhe-conteudo").innerHTML = `
      ${galeriaHtml(p)}
      <div class="detalhe-info">
        ${categoriasHtml(p)}
        <h2 id="detalhe-titulo">${esc(p.nome)}</h2>
        <p class="detalhe-preco">${p.preco ? `<small>a partir de</small>${brl(Number(p.preco))}` : `<small>valor</small>Sob consulta`}</p>
        ${p.descricao ? `<div class="detalhe-desc">${esc(p.descricao).split(/\n{2,}/).map((par) => `<p>${par.replace(/\n/g, "<br>")}</p>`).join("")}</div>` : ""}
        ${cores.length && !ehChaveiro ? `<fieldset class="detalhe-grupo"><legend>Cor</legend>
          <div class="ci-cores">${cores.map((cor) => `<button type="button" class="ci-chip" data-cor-detalhe="${esc(cor.nome)}" aria-pressed="false"><span class="peca-cor" style="${amostraCor(cor.hex)}"></span>${esc(cor.nome)}</button>`).join("")}</div>
          ${c.outrasCores ? `<p class="detalhe-obs">Quer outra cor? Adicione e escreva a cor no carrinho.</p>` : ""}</fieldset>` : ""}
        <div class="detalhe-frete">
          <form class="df-linha" data-frete-detalhe novalidate>
            <label class="campo-pedido">Entrega para o CEP
              <input name="cep-peca" inputmode="numeric" autocomplete="postal-code" placeholder="00000-000" maxlength="9" value="${esc(cepSalvo())}">
            </label>
            <button type="submit" class="botao botao-contorno">Calcular</button>
          </form>
          <div class="df-resultado" aria-live="polite"></div>
          <p class="prazo-producao" data-prazo-peca hidden></p>
        </div>
        ${linhas.length ? `<h3>Características</h3>
          <dl class="detalhe-tabela">${linhas.map(([k, v, obs]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}${obs ? `<small>${esc(obs)}</small>` : ""}</dd></div>`).join("")}</dl>` : ""}
        <div class="detalhe-acoes">
          ${ehChaveiro ? `<button type="button" class="botao botao-principal" data-personalizar>Escrever o nome e ver como fica</button>`
            : `<button type="button" class="botao botao-principal" data-add="${esc(p.id)}">Adicionar ao carrinho</button>`}
          <a class="botao botao-contorno" href="${esc(linkPedido(p.nome))}" target="_blank" rel="noopener">Tirar dúvida</a>
        </div>
      </div>`;
    pecaAberta = p;
    F.diasProducao(sb, site, comPrazo([{ id: p.id, qtd: 1 }])).then((dias) => {
      const alvo = dialogo.querySelector("[data-prazo-peca]");
      if (pecaAberta !== p || !dias || !alvo) return;
      alvo.innerHTML = textoProducao(dias);
      alvo.hidden = false;
    });
    if (!dialogo.open) dialogo.showModal();
    dialogo.querySelector(".detalhe-conteudo").scrollTop = 0;
    prepararGaleria();
    if (cepSalvo()) freteDaPeca();
    if (mudarEndereco) history.pushState({ peca: id }, "", `#peca-${encodeURIComponent(id)}`);
    document.title = `${p.nome} | HPR Print 3D`;
  }
  // ---------- Carrossel de fotos do detalhe ----------
  function galeriaHtml(p) {
    const fotos = p.fotos;
    if (!fotos.length) return `<div class="detalhe-foto vazia"><span class="sem-foto">Foto em breve</span></div>`;
    const varias = fotos.length > 1;
    const bg = (u) => `--foto:url('${esc(u).replace(/'/g, "%27")}')`;
    return `<div class="detalhe-foto${varias ? " varias" : ""}" ${varias ? `role="region" aria-roledescription="carrossel" aria-label="Fotos de ${esc(p.nome)}"` : ""}>
      <div class="galeria-trilho" ${varias ? `tabindex="0"` : ""}>
        ${fotos.map((u, i) => `<div class="galeria-slide" style="${bg(u)}" ${varias ? `role="group" aria-roledescription="foto" aria-label="${i + 1} de ${fotos.length}"` : ""}>
          <a href="${esc(u)}" target="_blank" rel="noopener" class="detalhe-foto-link" aria-label="Abrir a foto ${varias ? i + 1 + " " : ""}de ${esc(p.nome)} em tamanho original">
            <img src="${esc(u)}" alt="${esc(p.nome)}${varias ? `, foto ${i + 1}` : ""}" ${i ? `loading="lazy"` : ""} draggable="false">
          </a></div>`).join("")}
      </div>
      ${varias ? `<button type="button" class="galeria-seta anterior" data-ir="-1" aria-label="Foto anterior">‹</button>
        <button type="button" class="galeria-seta proxima" data-ir="1" aria-label="Próxima foto">›</button>
        <span class="galeria-conta" aria-live="polite">1 / ${fotos.length}</span>
        <div class="galeria-minis">${fotos.map((u, i) => `<button type="button" class="galeria-mini" data-foto="${i}" aria-label="Ver foto ${i + 1}" ${i ? "" : `aria-current="true"`}><img src="${esc(H.miniatura(u))}" alt="" loading="lazy"></button>`).join("")}</div>` : ""}
      <span class="detalhe-zoom" aria-hidden="true">Toque para ampliar</span>
    </div>`;
  }
  const semMovimento = matchMedia("(prefers-reduced-motion: reduce)");
  function prepararGaleria() {
    const caixa = dialogo.querySelector(".detalhe-foto.varias");
    if (!caixa) return;
    const trilho = caixa.querySelector(".galeria-trilho");
    const minis = [...caixa.querySelectorAll(".galeria-mini")];
    const total = minis.length;
    let atual = 0;
    const marcar = (i) => {
      atual = i;
      caixa.querySelector(".galeria-conta").textContent = `${i + 1} / ${total}`;
      minis.forEach((m, k) => (k === i ? m.setAttribute("aria-current", "true") : m.removeAttribute("aria-current")));
      minis[i].scrollIntoView({ block: "nearest", inline: "nearest" });
      caixa.querySelector(".anterior").disabled = i === 0;
      caixa.querySelector(".proxima").disabled = i === total - 1;
    };
    const ir = (i) => {
      i = Math.max(0, Math.min(total - 1, i));
      trilho.scrollTo({ left: i * trilho.clientWidth, behavior: semMovimento.matches ? "auto" : "smooth" });
      marcar(i);
    };
    let quadro = 0;
    trilho.addEventListener("scroll", () => {
      cancelAnimationFrame(quadro);
      quadro = requestAnimationFrame(() => {
        const i = Math.round(trilho.scrollLeft / Math.max(1, trilho.clientWidth));
        if (i !== atual && i >= 0 && i < total) marcar(i);
      });
    }, { passive: true });
    caixa.addEventListener("click", (e) => {
      const b = e.target.closest("[data-ir],[data-foto]");
      if (!b) return;
      ir(b.dataset.foto !== undefined ? Number(b.dataset.foto) : atual + Number(b.dataset.ir));
    });
    caixa.irPara = ir;
    caixa.atual = () => atual;
    marcar(0);
  }
  // Setas do teclado passam as fotos enquanto o detalhe está aberto
  dialogo.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    if (e.target.closest("input, textarea, select")) return;
    const caixa = dialogo.querySelector(".detalhe-foto.varias");
    if (!caixa?.irPara) return;
    e.preventDefault();
    caixa.irPara(caixa.atual() + (e.key === "ArrowRight" ? 1 : -1));
  });

  function fecharDetalhe(voltarEndereco) {
    if (dialogo.open) dialogo.close();
    document.title = "HPR Print 3D | Peças impressas em 3D";
    if (voltarEndereco && location.hash.startsWith("#peca-")) history.pushState({}, "", location.pathname + location.search);
  }
  dialogo.addEventListener("click", (e) => {
    if (e.target === dialogo || e.target.closest("[data-fechar]")) { fecharDetalhe(true); return; }
    const b = e.target.closest("[data-add]");
    if (b) { adicionar(b.dataset.add, dialogo.querySelector('[data-cor-detalhe][aria-pressed="true"]')?.dataset.corDetalhe); fecharDetalhe(true); return; }
    const cor = e.target.closest("[data-cor-detalhe]");
    if (cor) {
      const marcada = cor.getAttribute("aria-pressed") === "true";
      dialogo.querySelectorAll("[data-cor-detalhe]").forEach((x) => x.setAttribute("aria-pressed", String(x === cor && !marcada)));
      return;
    }
    if (e.target.closest("[data-personalizar]")) { fecharDetalhe(true); irPara("chaveiro"); }
  });
  dialogo.addEventListener("cancel", (e) => { e.preventDefault(); fecharDetalhe(true); });
  window.addEventListener("popstate", () => {
    const m = location.hash.match(/^#peca-(.+)$/);
    if (m) abrirDetalhe(decodeURIComponent(m[1]), false); else { fecharDetalhe(false); if (location.hash === "#carrinho") abrirCarrinho(); }
  });

  filtros.addEventListener("click", (e) => {
    const b = e.target.closest("[data-cat]");
    if (!b) return;
    filtroAtual = b.dataset.cat;
    busca = campoBusca.value = "";
    desenharFiltros();
    desenharGrade();
  });

  // ---------- Faixa de Natal ----------
  // site.natal = { modo: "auto" | "ligado" | "desligado", prazo: "AAAA-MM-DD" } (aba Loja da oficina).
  // "auto" (padrão): aparece de 1º/11 até 24/12. Com prazo, conta até o fim do prazo; sem prazo, conta até o Natal.
  let relogioNatal = null;
  function mostrarNatal() {
    const cfg = site.natal || {};
    const modo = cfg.modo || "auto";
    const agora = new Date();
    const ano = agora.getMonth() === 11 || agora.getMonth() === 10 ? agora.getFullYear() : null;
    const natal = ano && new Date(ano, 11, 25);
    const inicio = ano && new Date(ano, 10, 1);
    natalAtivo = !!ano && modo !== "desligado" && agora < natal && (modo === "ligado" || agora >= inicio);
    const faixa = document.getElementById("faixa-natal");
    faixa.hidden = !natalAtivo;
    clearInterval(relogioNatal);
    if (!natalAtivo) return;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cfg.prazo || "");
    const prazo = m && new Date(+m[1], +m[2] - 1, +m[3], 23, 59, 59);
    const dataCurta = (d) => d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
    const $t = (id) => document.getElementById(id);
    const botao = $t("natal-ver");
    let alvo = natal, rotulo = "para o Natal";
    if (prazo && agora <= prazo) {
      $t("natal-titulo").textContent = `Encomende até ${dataCurta(prazo)} e receba antes do Natal`;
      $t("natal-sub").textContent = "Cada peça é impressa por encomenda, por ordem de chegada.";
      alvo = prazo; rotulo = "para encerrar";
    } else if (prazo) {
      $t("natal-titulo").textContent = "Ainda dá tempo?";
      $t("natal-sub").textContent = "O prazo das encomendas de Natal passou, mas chama a gente no WhatsApp que a gente vê o que dá pra fazer.";
      botao.textContent = "Chamar no WhatsApp";
      botao.href = linkPedido("uma peça de Natal");
      botao.target = "_blank"; botao.rel = "noopener";
      alvo = null;
    }
    const conta = $t("natal-conta");
    conta.hidden = !alvo;
    const tic = () => {
      const s = Math.max(0, Math.floor((alvo - new Date()) / 1000));
      const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), mi = Math.floor((s % 3600) / 60);
      const bloco = (n, nome) => `<span class="bloco"><b>${String(n).padStart(2, "0")}</b><small>${nome}</small></span>`;
      conta.innerHTML = bloco(d, d === 1 ? "dia" : "dias") + bloco(h, "horas") + bloco(mi, "min");
      conta.setAttribute("aria-label", `Faltam ${d} dias e ${h} horas ${rotulo}`);
    };
    if (alvo) { tic(); relogioNatal = setInterval(tic, 30000); }
  }
  document.getElementById("natal-ver").addEventListener("click", (e) => {
    const cat = todasCats().find(ehNatal);
    if (!cat || e.currentTarget.target === "_blank") return;
    filtroAtual = cat;
    busca = campoBusca.value = "";
    desenharFiltros();
    desenharGrade();
  });

  // ---------- Carrinho ----------
  const numeroZap = () => String(site.whatsapp || "5561981600889").replace(/\D/g, "");
  const H = window.HPR_ITENS;
  const C = window.HPR_CHAVEIRO;
  const CHAVE_CARRINHO = "hpr-carrinho";
  const CHAVE_CEP = "hpr-cep";
  const mascaraCep = (v) => { const d = String(v || "").replace(/\D/g, "").slice(0, 8); return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d; };
  const cepSalvo = () => { try { const c = mascaraCep(localStorage.getItem(CHAVE_CEP)); return c.length === 9 ? c : ""; } catch { return ""; } };
  const guardarCep = (c) => { try { localStorage.setItem(CHAVE_CEP, mascaraCep(c)); } catch {} };
  const irPara = (id) => document.getElementById(id).scrollIntoView({ behavior: semMovimento.matches ? "auto" : "smooth" });

  // Peça do catálogo que é o chaveiro com nome. Sem ela no catálogo, o chaveiro continua disponível, com valor sob consulta.
  const CHAVEIRO_AVULSO = { id: "chaveiro-nome", nome: "Chaveiro com nome", fotos: [], foto: "", cores: [], caracteristicas: { largura: 10, altura: 4, profundidade: 0.6, peso: 15 } };
  // "Chaveiro com nome" ganha de "Chaveiro de Natal com nome" e de "Chaveiro personalizado".
  const pecaChaveiro = () => {
    const l = pecas.filter((p) => /chaveiro/i.test(p.nome));
    return l.find((p) => /\bnomes?\b/i.test(p.nome) && !/natal|cart/i.test(p.nome)) || l.find((p) => /\bnomes?\b/i.test(p.nome)) || l.find((p) => /personaliz/i.test(p.nome)) || null;
  };
  const nomeItem = (i) => { const p = pecaDe(i.id); return i.personalizacao ? `${p?.nome || CHAVEIRO_AVULSO.nome}: ${i.personalizacao.nome}` : p?.nome || i.nome; };
  const MAX_ITENS = 30;
  let carrinho = []; // { id, nome, qtd, cor, medida?, personalizacao? }  (medida = { largura, altura, profundidade, obs } em texto; personalizacao: ver itens.js)
  let pecaDoPedido = null; // peça do catálogo escolhida (para as medidas do frete)
  const qtdLimite = (v) => Math.min(99, Math.max(1, parseInt(v, 10) || 1));
  const lerSalvo = (texto) => {
    try {
      const l = JSON.parse(texto || "[]");
      return Array.isArray(l) ? l.filter((i) => i && i.id && i.nome).slice(0, MAX_ITENS).map((i) => {
        const item = { id: String(i.id), nome: String(i.nome).slice(0, 120), qtd: qtdLimite(i.qtd), cor: String(i.cor || "").slice(0, 120) };
        if (i.medida && typeof i.medida === "object") {
          item.medida = { largura: String(i.medida.largura ?? ""), altura: String(i.medida.altura ?? ""), profundidade: String(i.medida.profundidade ?? ""), obs: String(i.medida.obs ?? "").slice(0, 200) };
        }
        const pers = H.personalizacaoDe(i.personalizacao);
        if (pers) { pers.nome = C.limpar(pers.nome).trim(); if (pers.nome) item.personalizacao = pers; }
        return item;
      }) : [];
    } catch { return []; }
  };
  try { carrinho = lerSalvo(localStorage.getItem(CHAVE_CARRINHO)); } catch {}
  const guardarCarrinho = () => { try { localStorage.setItem(CHAVE_CARRINHO, JSON.stringify(carrinho)); } catch {} };
  const pecaDe = (id) => pecas.find((x) => x.id === id) || (id === CHAVEIRO_AVULSO.id ? CHAVEIRO_AVULSO : undefined);
  const totalUnidades = () => carrinho.reduce((s, i) => s + i.qtd, 0);

  // Cor: bolinhas do catálogo (pode marcar mais de uma) + campo livre para outra cor. Tudo vira o texto "Azul, Branco, verde-água".
  const partesCor = (i) => {
    const catalogo = (pecaDe(i.id)?.cores || []).map((c) => c.nome);
    const sel = [], livre = [];
    for (const x of String(i.cor || "").split(/\s*,\s*/).filter(Boolean)) {
      const nome = catalogo.find((n) => n.toLowerCase() === x.toLowerCase());
      (nome ? sel : livre).push(nome || x);
    }
    return { sel, livre: livre.join(", ") };
  };
  const comporCor = (sel, livre) => [...sel, String(livre).trim()].filter(Boolean).join(", ").slice(0, 120);
  const temMedida = (i) => !!i.medida;
  const medidaPreenchida = (m) => ["largura", "altura", "profundidade"].some((k) => Number(String(m?.[k] ?? "").replace(",", ".")) > 0);
  const indiceMedidaIncompleta = () => carrinho.findIndex((i) => temMedida(i) && !medidaPreenchida(i.medida));
  const tamanhoPadrao = (p) => {
    const c = p?.caracteristicas || {};
    const m = [c.largura, c.altura, c.profundidade].filter((x) => Number(x) > 0);
    return m.length ? `${m.map(fmt).join(" × ")} cm` : "";
  };

  const dlgCarrinho = document.getElementById("carrinho");
  const formPedido = document.getElementById("form-pedido");

  function adicionar(id, cor = "") {
    const p = pecaDe(id);
    if (!p) return;
    const existente = carrinho.find((i) => i.id === id && i.cor === cor && !i.medida && !i.personalizacao);
    if (existente) existente.qtd = qtdLimite(existente.qtd + 1);
    else if (carrinho.length >= MAX_ITENS) { avisarCarrinho("O carrinho está cheio. Finalize este pedido e faça outro para o resto."); return; }
    else carrinho.push({ id, nome: p.nome, qtd: 1, cor });
    guardarCarrinho();
    desenharCarrinho();
    pulsarContador();
    avisarCarrinho(`${p.nome} está no carrinho`, true);
  }
  const pulsarContador = () => document.querySelectorAll("[data-carrinho-qtd]").forEach((el) => window.hprMov?.pulsar(el));
  let tempoToast;
  function avisarCarrinho(texto, comLink) {
    const t = document.getElementById("toast-carrinho");
    document.getElementById("toast-carrinho-texto").textContent = texto;
    document.getElementById("toast-carrinho-ver").hidden = !comLink;
    t.hidden = false;
    clearTimeout(tempoToast);
    tempoToast = setTimeout(() => (t.hidden = true), 4500);
  }
  document.getElementById("toast-carrinho-ver").addEventListener("click", () => { document.getElementById("toast-carrinho").hidden = true; abrirCarrinho(); });

  const linhaResumo = (i) => `<li><b>${i.qtd}×</b> ${esc(i.nome)}${i.cor ? ` <small>(${esc(i.cor)})</small>` : ""}${temMedida(i) ? ` <small class="resumo-medida">medida personalizada</small>` : ""}</li>`;

  function desenharCarrinho() {
    const n = totalUnidades();
    document.querySelectorAll("[data-carrinho-qtd]").forEach((el) => { el.textContent = n; el.hidden = !n; });
    document.querySelectorAll("[data-abrir-carrinho]").forEach((el) => el.setAttribute("aria-label", n ? `Carrinho, ${n} ${n > 1 ? "itens" : "item"}` : "Carrinho"));

    // No formulário: o resumo do carrinho entra no lugar dos campos de peça, quantidade e cor
    const vazio = !carrinho.length;
    const comMedida = carrinho.some(temMedida);
    document.getElementById("bloco-carrinho").hidden = vazio;
    document.getElementById("campos-livres").hidden = !vazio;
    document.getElementById("pedido-peca").required = vazio;
    document.getElementById("resumo-carrinho").innerHTML = carrinho.map(linhaResumo).join("");
    document.getElementById("resumo-aprovacao").hidden = !comMedida;
    document.getElementById("carrinho-aviso").hidden = !comMedida;

    // Janela do carrinho
    const lista = document.getElementById("carrinho-lista");
    if (!vazio) {
      lista.innerHTML = carrinho.map((i, k) => {
        const p = pecaDe(i.id);
        const cores = p?.cores || [];
        const { sel, livre } = partesCor(i);
        const m = i.medida;
        const padrao = tamanhoPadrao(p);
        const preco = temMedida(i) ? "Valor sob orçamento" : Number(p?.preco) > 0 ? brl(Number(p.preco) * i.qtd) : "Sob consulta";
        return `<div class="carrinho-item" data-k="${k}">
          <div class="ci-foto${i.personalizacao ? " ci-chaveiro" : ""}">${i.personalizacao ? "" : p?.foto ? `<img src="${esc(H.miniatura(p.foto))}" alt="" loading="lazy">` : ""}</div>
          <div class="ci-corpo">
            <strong>${esc(i.nome)}</strong>
            <span class="ci-preco">${preco}</span>
          </div>
          <div class="ci-qtd" role="group" aria-label="Quantidade de ${esc(i.nome)}">
            <button type="button" data-menos aria-label="Diminuir">−</button><output>${i.qtd}</output><button type="button" data-mais aria-label="Aumentar">+</button>
          </div>
          <button type="button" class="ci-remover" data-remover-item aria-label="Remover ${esc(i.nome)}">×</button>
          ${i.personalizacao ? opcoesChaveiro(i) : `<div class="ci-opcoes">
            <div class="ci-bloco">
              <span class="ci-rotulo">Cor <small>${cores.length ? "toque nas bolinhas (pode escolher mais de uma)" : "escreva a cor que você quer"}</small></span>
              ${cores.length ? `<div class="ci-cores">${cores.map((c) => `<button type="button" class="ci-chip" data-cor-nome="${esc(c.nome)}" aria-pressed="${sel.includes(c.nome)}"><span class="peca-cor" style="${amostraCor(c.hex)}"></span>${esc(c.nome)}</button>`).join("")}</div>` : ""}
              <input class="ci-livre" data-cor-livre value="${esc(livre)}" maxlength="80" placeholder="${cores.length ? "Outra cor? Escreva aqui (ex.: verde-água)" : "Ex.: azul e branco"}" aria-label="Outra cor para ${esc(i.nome)}">
            </div>
            <div class="ci-bloco">
              <label class="ci-medida-toggle"><input type="checkbox" data-medida-on ${m ? "checked" : ""}> <span>Quero uma <b>medida personalizada</b>${padrao ? ` <small>(padrão: ${esc(padrao)})</small>` : ""}</span></label>
              ${m ? `<div class="ci-medida">
                <div class="ci-medidas-campos">
                  <label>Largura<input data-med="largura" inputmode="decimal" value="${esc(m.largura)}" placeholder="cm"></label>
                  <label>Altura<input data-med="altura" inputmode="decimal" value="${esc(m.altura)}" placeholder="cm"></label>
                  <label>Profundidade<input data-med="profundidade" inputmode="decimal" value="${esc(m.profundidade)}" placeholder="cm"></label>
                </div>
                <input class="ci-livre" data-med="obs" value="${esc(m.obs)}" maxlength="200" placeholder="Algo mais sobre o tamanho? (opcional)" aria-label="Observação sobre a medida">
                <p class="ci-aprovacao">Medida diferente muda o material, o tempo de impressão e o custo. Por isso o orçamento passa por aprovação nossa antes de você pagar ou de a gente começar.</p>
              </div>` : ""}
            </div>
          </div>`}
        </div>`;
      }).join("");
      const contaveis = carrinho.filter((i) => !temMedida(i));
      const todosComPreco = contaveis.every((i) => Number(pecaDe(i.id)?.preco) > 0) && contaveis.length === carrinho.length;
      const soma = contaveis.reduce((s, i) => s + Number(pecaDe(i.id)?.preco || 0) * i.qtd, 0);
      document.getElementById("carrinho-total").innerHTML = soma > 0
        ? `${todosComPreco ? "Estimativa das peças" : "Estimativa (sem as peças sob consulta ou com medida personalizada)"}: <b>${brl(soma)}</b><small>Confirmamos o valor final, com cor e tamanho, antes de começar.</small>`
        : `<small>Confirmamos o valor, a cor e o prazo antes de começar a imprimir.</small>`;
      desenharChaveirosDoCarrinho();
    } else {
      lista.innerHTML = `<div class="vazio"><strong>Seu carrinho está vazio</strong>Toque em “Adicionar” nas peças que quiser levar. Dá para juntar várias num pedido só.</div>`;
      document.getElementById("carrinho-total").innerHTML = "";
    }
    document.getElementById("carrinho-finalizar").hidden = vazio;
    atualizarProducao();
    atualizarFreteDoCarrinho();
  }

  function abrirCarrinho() { if (location.hash === "#carrinho") history.replaceState({}, "", location.pathname + location.search); desenharCarrinho(); if (!dlgCarrinho.open) dlgCarrinho.showModal(); }
  function fecharCarrinho() { if (dlgCarrinho.open) dlgCarrinho.close(); }
  document.querySelectorAll("[data-abrir-carrinho]").forEach((el) => el.addEventListener("click", abrirCarrinho));
  document.getElementById("editar-carrinho").addEventListener("click", abrirCarrinho);
  dlgCarrinho.addEventListener("click", (e) => {
    if (e.target === dlgCarrinho || e.target.closest("[data-fechar-carrinho]")) { fecharCarrinho(); return; }
    const linha = e.target.closest("[data-k]");
    if (!linha) return;
    const k = Number(linha.dataset.k);
    const i = carrinho[k];
    if (!i) return;
    if (e.target.closest("[data-mais]")) i.qtd = qtdLimite(i.qtd + 1);
    else if (e.target.closest("[data-menos]")) i.qtd = qtdLimite(i.qtd - 1);
    else if (e.target.closest("[data-remover-item]")) { carrinho.splice(k, 1); if (editando !== null) { editando = null; desenharChaveiro(); } }
    else if (e.target.closest("[data-editar-chaveiro]")) { fecharCarrinho(); editarChaveiro(k); return; }
    else if (e.target.closest("[data-cor-nome]")) {
      const nome = e.target.closest("[data-cor-nome]").dataset.corNome;
      const { sel, livre } = partesCor(i);
      i.cor = comporCor(sel.includes(nome) ? sel.filter((x) => x !== nome) : [...sel, nome], livre);
    } else if (e.target.closest("[data-medida-on]")) {
      if (e.target.closest("[data-medida-on]").checked) i.medida = { largura: "", altura: "", profundidade: "", obs: "" };
      else delete i.medida;
    } else return;
    guardarCarrinho();
    desenharCarrinho();
  });
  dlgCarrinho.addEventListener("input", (e) => {
    const linha = e.target.closest("[data-k]");
    const i = linha && carrinho[Number(linha.dataset.k)];
    if (!i) return;
    if (e.target.matches("[data-cor-livre]")) {
      i.cor = comporCor(partesCor(i).sel, e.target.value);
    } else if (e.target.matches("[data-med]")) {
      i.medida = { ...i.medida, [e.target.dataset.med]: e.target.value };
    } else return;
    guardarCarrinho();
    document.getElementById("resumo-carrinho").innerHTML = carrinho.map(linhaResumo).join("");
  });
  // Antes de seguir: medida personalizada precisa de pelo menos uma medida
  function conferirMedidas() {
    const k = indiceMedidaIncompleta();
    if (k < 0) return true;
    abrirCarrinho();
    const campo = dlgCarrinho.querySelector(`[data-k="${k}"] [data-med="largura"]`);
    campo?.focus();
    avisarCarrinho(`Informe pelo menos uma medida (em cm) de ${carrinho[k].nome}, ou desmarque a medida personalizada.`);
    return false;
  }
  document.getElementById("carrinho-finalizar").addEventListener("click", () => {
    if (!conferirMedidas()) return;
    fecharCarrinho();
    irPara("pedido");
    if (!freteAtual) usarCepSalvo();
    setTimeout(() => formPedido.querySelector('[name="nome"]').focus({ preventScroll: true }), 400);
  });
  // Peças que saíram do catálogo (ou mudaram de nome) são acertadas quando o catálogo chega
  function acertarCarrinho() {
    // Chaveiro já montado passa para a peça do catálogo quando ela existe, e continua no carrinho quando ela sai
    const idChaveiro = pecaChaveiro()?.id || CHAVEIRO_AVULSO.id;
    carrinho.forEach((i) => { if (i.personalizacao) i.id = idChaveiro; });
    carrinho = carrinho.filter((i) => pecaDe(i.id)).map((i) => ({ ...i, nome: nomeItem(i) }));
    guardarCarrinho();
    desenharCarrinho();
  }
  // Com várias abas abertas, o carrinho acompanha
  window.addEventListener("storage", (e) => {
    if (e.key !== CHAVE_CARRINHO) return;
    carrinho = lerSalvo(e.newValue);
    if (editando !== null) { editando = null; desenharChaveiro(); }
    desenharCarrinho();
  });

  grade.addEventListener("click", (e) => {
    const b = e.target.closest("[data-add]");
    if (b) adicionar(b.dataset.add);
  });

  // ---------- Chaveiro com nome ----------
  const $c = (id) => document.getElementById("chaveiro-" + id);
  let chav = { nome: "", fonte: C.FONTES[0].id, corNome: null, corBase: null };
  let editando = null; // posição no carrinho do chaveiro que está sendo trocado
  let vezPrevia = 0;
  // Duas cores no mínimo, senão nome e base ficam iguais; "transparente" e cores sem amostra também valem
  const coresChaveiro = () => { const l = (pecaChaveiro()?.cores || []).filter((c) => c?.nome); return l.length > 1 ? l : C.CORES; };

  function prepararChaveiro() {
    const cores = coresChaveiro();
    const achar = (c) => c && cores.find((x) => x.nome === c.nome);
    const corNome = achar(chav.corNome) || cores.find((c) => /branc/i.test(c.nome)) || cores[0];
    const corBase = achar(chav.corBase) || cores.find((c) => /rosa/i.test(c.nome) && c !== corNome) || cores.find((c) => c !== corNome);
    chav = { ...chav, corNome, corBase };
    $c("nome").maxLength = C.MAX_LETRAS;
    C.FONTES.forEach((f) => C.carregarFonte(f.id).catch(() => {})); // os botões mostram cada letra
    $c("dica").textContent = `Até ${C.MAX_LETRAS} letras. Vale acento, número, espaço e & . - '`;
    desenharChaveiro();
  }
  function desenharChaveiro() {
    const chips = (qual) => coresChaveiro().map((c, k) => `<button type="button" class="ci-chip" data-${qual}="${k}" aria-pressed="${c.nome === chav[qual === "cor-nome" ? "corNome" : "corBase"]?.nome}"><span class="peca-cor" style="${amostraCor(c.hex)}"></span>${esc(c.nome)}</button>`).join("");
    $c("cor-nome").innerHTML = chips("cor-nome");
    $c("cor-base").innerHTML = chips("cor-base");
    $c("fontes").innerHTML = C.FONTES.map((f) => `<button type="button" class="chaveiro-fonte" data-fonte="${f.id}" aria-pressed="${f.id === chav.fonte}" style="font-family:'chaveiro-${f.id}',var(--font-body)">${esc(f.nome)}</button>`).join("");
    const p = pecaChaveiro();
    $c("preco").innerHTML = Number(p?.preco) > 0 ? `<small>a partir de</small>${brl(Number(p.preco))}` : `<small>valor</small>Sob consulta`;
    $c("adicionar").textContent = editando === null ? "Adicionar ao carrinho" : "Salvar no carrinho";
    desenharPrevia();
  }
  async function desenharPrevia() {
    const vez = (vezPrevia += 1);
    const nome = chav.nome.trim();
    const mesma = chav.corNome?.nome === chav.corBase?.nome;
    $c("aviso").hidden = !mesma;
    if (mesma) $c("aviso").textContent = "Com a mesma cor nos dois, o nome aparece só pelo relevo.";
    try { await C.carregarFonte(chav.fonte); } catch {
      if (vez === vezPrevia) $c("tamanho").textContent = "Não deu para carregar essa letra agora. O pedido funciona do mesmo jeito.";
      return;
    }
    if (vez !== vezPrevia) return;
    const p = { ...chav, nome: nome || "Helena" };
    const m = C.medir(p.nome, p.fonte);
    $c("mesa").innerHTML = C.svg(p);
    $c("tamanho").textContent = `${nome ? "" : "Exemplo. "}Cerca de ${fmt(m.comprimento / 10)} cm de comprimento, com a argola.${m.corpo < 14 ? " Nome comprido deixa a letra pequena: um mais curto sai mais nítido." : ""}`;
  }
  $c("nome").addEventListener("input", (e) => {
    const limpo = C.limpar(e.target.value);
    if (limpo !== e.target.value && !e.isComposing) e.target.value = limpo;
    chav.nome = limpo;
    e.target.removeAttribute("aria-invalid");
    desenharPrevia();
  });
  document.getElementById("form-chaveiro").addEventListener("click", (e) => {
    const b = e.target.closest("[data-fonte], [data-cor-nome], [data-cor-base]");
    if (!b) return;
    const d = b.dataset;
    if (d.fonte) chav.fonte = d.fonte;
    else if (d.corNome !== undefined) chav.corNome = coresChaveiro()[Number(d.corNome)];
    else chav.corBase = coresChaveiro()[Number(d.corBase)];
    b.parentElement.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    desenharPrevia();
  });
  document.getElementById("form-chaveiro").addEventListener("submit", (e) => {
    e.preventDefault();
    const pers = H.personalizacaoDe({ tipo: "chaveiro", ...chav });
    if (!pers) {
      $c("aviso").textContent = "Escreva o nome que vai no chaveiro.";
      $c("aviso").hidden = false;
      $c("nome").setAttribute("aria-invalid", "true");
      $c("nome").focus();
      return;
    }
    const item = { id: (pecaChaveiro() || CHAVEIRO_AVULSO).id, qtd: 1, cor: C.textoCor(pers), personalizacao: pers };
    item.nome = nomeItem(item);
    const trocar = editando !== null && carrinho[editando]?.personalizacao;
    const igual = carrinho.find((i) => JSON.stringify(i.personalizacao) === JSON.stringify(pers));
    if (trocar) carrinho[editando] = { ...item, qtd: carrinho[editando].qtd };
    else if (igual) igual.qtd = qtdLimite(igual.qtd + 1);
    else if (carrinho.length >= MAX_ITENS) { avisarCarrinho("O carrinho está cheio. Finalize este pedido e faça outro para o resto."); return; }
    else carrinho.push(item);
    editando = null;
    chav.nome = $c("nome").value = "";
    guardarCarrinho();
    desenharCarrinho();
    desenharChaveiro();
    pulsarContador();
    avisarCarrinho(trocar ? `Chaveiro ${pers.nome} atualizado` : `Chaveiro ${pers.nome} está no carrinho`, true);
  });
  function editarChaveiro(k) {
    const p = carrinho[k]?.personalizacao;
    if (!p) return;
    editando = k;
    chav = { ...chav, nome: C.limpar(p.nome), fonte: C.fonteDe(p.fonte).id, corNome: p.corNome, corBase: p.corBase };
    $c("nome").value = chav.nome;
    prepararChaveiro();
    irPara("chaveiro");
  }
  const opcoesChaveiro = (i) => `<div class="ci-opcoes ci-personalizado">
      <p>Letra ${esc(C.fonteDe(i.personalizacao.fonte).nome)}. ${esc(i.cor)}.</p>
      <button type="button" class="botao-link-inline" data-editar-chaveiro>Trocar nome, letra ou cor</button>
    </div>`;
  function desenharChaveirosDoCarrinho() {
    document.querySelectorAll("#carrinho-lista [data-k]").forEach((linha) => {
      const p = carrinho[Number(linha.dataset.k)]?.personalizacao;
      const caixa = linha.querySelector(".ci-chaveiro");
      if (p && caixa) C.carregarFonte(p.fonte).then(() => { caixa.innerHTML = C.svg(p, { folga: 3 }); }).catch(() => {});
    });
  }

  // ---------- Sessão do cliente (se ele entrou em "Meus pedidos") ----------
  function sessaoCliente() {
    try {
      const ref = (window.HPR_SUPABASE?.url || "").match(/https:\/\/([a-z0-9]+)\./)?.[1];
      const s = JSON.parse(localStorage.getItem(`sb-${ref}-auth-token`) || "null");
      if (!s?.access_token || !s.user || (s.expires_at && s.expires_at * 1000 < Date.now() + 60000)) return null;
      return { token: s.access_token, id: s.user.id, email: s.user.email, nome: s.user.user_metadata?.full_name || s.user.user_metadata?.name || "" };
    } catch { return null; }
  }
  const cliente = sessaoCliente();
  if (cliente) {
    const form = document.getElementById("form-pedido");
    if (!form.email.value) form.email.value = cliente.email || "";
    if (!form.nome.value) form.nome.value = cliente.nome || "";
    document.getElementById("link-conta").title = "Ver seus pedidos";
  }

  // ---------- Imagens de referência ----------
  const MAX_REFS = 3;
  let refs = []; // { blob, url }
  const caixaRefs = document.getElementById("referencias");
  const botaoAdd = document.getElementById("ref-adicionar");

  async function reduzir(arquivo) {
    const img = await new Promise((ok, falha) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = falha;
      i.src = URL.createObjectURL(arquivo);
    });
    const fator = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * fator);
    c.height = Math.round(img.height * fator);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(img.src);
    return await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.85));
  }
  function desenharRefs() {
    caixaRefs.querySelectorAll(".ref-item").forEach((el) => el.remove());
    refs.forEach((r, i) => {
      const el = document.createElement("div");
      el.className = "ref-item";
      el.innerHTML = `<img src="${r.url}" alt="Imagem de referência ${i + 1}"><button type="button" aria-label="Remover imagem ${i + 1}" data-remover="${i}">×</button>`;
      caixaRefs.insertBefore(el, botaoAdd);
    });
    botaoAdd.hidden = refs.length >= MAX_REFS;
  }
  document.getElementById("ref-arquivos").addEventListener("change", async (e) => {
    const erro = document.getElementById("pedido-erro");
    for (const arq of [...e.target.files].slice(0, MAX_REFS - refs.length)) {
      try {
        const blob = await reduzir(arq);
        refs.push({ blob, url: URL.createObjectURL(blob) });
      } catch {
        erro.textContent = `Não consegui abrir "${arq.name}". Use foto JPG, PNG ou WEBP.`;
        erro.hidden = false;
      }
    }
    e.target.value = "";
    desenharRefs();
  });
  caixaRefs.addEventListener("click", (e) => {
    const b = e.target.closest("[data-remover]");
    if (!b) return;
    const [r] = refs.splice(Number(b.dataset.remover), 1);
    URL.revokeObjectURL(r.url);
    desenharRefs();
  });

  // ---------- Envio do pedido ----------
  const sb = window.HPR_SUPABASE || {};
  const cabecalhos = (extra = {}) => ({ apikey: sb.chave, ...(cliente ? { Authorization: "Bearer " + cliente.token } : {}), ...extra });
  const comTempo = (promessa, ms) => Promise.race([promessa, new Promise((_, falha) => setTimeout(() => falha(new Error("tempo esgotado")), ms))]);

  async function enviarReferencias(codigo) {
    const caminhos = [];
    for (let i = 0; i < refs.length; i++) {
      const caminho = `${codigo}/${i + 1}-${Date.now().toString(36)}.jpg`;
      try {
        const r = await comTempo(fetch(`${sb.url}/storage/v1/object/referencias/${caminho}`, {
          method: "POST", headers: cabecalhos({ "Content-Type": "image/jpeg" }), body: refs[i].blob,
        }), 20000);
        if (r.ok) caminhos.push(caminho);
      } catch {}
    }
    return caminhos;
  }
  async function registrarPedido(pedido) {
    if (!sb.url || !sb.chave) return false;
    const gravar = (corpo) => comTempo(fetch(`${sb.url}/rest/v1/pedidos`, {
      method: "POST",
      headers: cabecalhos({ "Content-Type": "application/json", Prefer: "return=minimal" }),
      body: JSON.stringify(corpo),
    }), 12000);
    try {
      const r = await gravar(pedido);
      if (r.ok) return true;
      if (r.status !== 400 && r.status !== 403) return false;
      // Banco ainda sem a coluna de itens: grava sem ela (a lista continua no nome da peça e na mensagem)
      const { itens, ...semItens } = pedido;
      if ((await gravar(semItens)).ok) return true;
      // Banco ainda sem as colunas de frete: grava sem elas (o frete continua na mensagem)
      const { cep, envio, frete, endereco, numero, complemento, bairro, uf, ...semFrete } = semItens;
      return (await gravar(semFrete)).ok;
    } catch { return false; }
  }

  // ---------- Simulador de frete ----------
  const F = window.HPR_FRETE;
  const campoCep = document.getElementById("pedido-cep");
  const caixaFrete = document.getElementById("frete-resultado");
  let freteAtual = null;   // { endereco, fonte, opcoes }
  let freteEscolhido = null;
  let pedidoFrete = 0;
  campoCep.addEventListener("input", () => {
    campoCep.value = mascaraCep(campoCep.value);
    if (campoCep.value.length === 9) simularFrete();
    else if (freteAtual) { freteAtual = null; freteEscolhido = null; caixaFrete.innerHTML = ""; }
  });
  campoCep.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); simularFrete(); } });
  document.getElementById("calcular-frete").addEventListener("click", () => simularFrete());
  // Com carrinho, o frete considera todas as peças numa caixa só
  const listaFrete = () => (carrinho.length ? carrinho.map((i) => ({ peca: H.pecaComMedida(pecaDe(i.id), i.medida), quantidade: i.qtd })) : null);
  function atualizarFreteDoCarrinho() { if (freteAtual?.fonte === "real") simularFrete(); }
  // Prazo de produção do carrinho: o que a oficina definiu (fixo, por peça ou pela fila de impressão)
  const comPrazo = (itens) => itens.map((i) => ({ id: i.id, qtd: i.qtd, medida: i.medida, prazo: pecaDe(i.id)?.caracteristicas?.prazoDias }));
  let producao = null;
  let vezProducao = 0;
  const textoProducao = (dias) => `<b>Produção: ${F.textoPrazo(0, dias)}.</b> ${F.modoPrazo(site) === "fila" ? "Estimativa com a fila de hoje, contando a partir da" : "Conta a partir da"} aprovação do pedido.`;
  async function atualizarProducao() {
    const vez = (vezProducao += 1);
    const dias = await F.diasProducao(sb, site, comPrazo(carrinho));
    if (vez !== vezProducao) return; // o carrinho mudou no meio do caminho
    producao = dias;
    for (const id of ["carrinho-prazo", "resumo-prazo"]) {
      const el = document.getElementById(id);
      el.hidden = !dias;
      el.innerHTML = dias ? textoProducao(dias) : "";
    }
    caixaFrete.querySelectorAll("[data-prazo-opcao]").forEach((el) => {
      const o = freteAtual?.opcoes.find((x) => x.id === el.dataset.prazoOpcao);
      if (o) el.textContent = F.prazoTotal(o, producao) || o.prazo;
    });
  }
  // CEP já informado numa peça: entra sozinho no pedido
  function usarCepSalvo() {
    if (campoCep.value || !cepSalvo()) return;
    campoCep.value = cepSalvo();
    simularFrete();
  }
  desenharCarrinho();
  document.getElementById("pedido-peca").addEventListener("change", (e) => {
    const nome = e.target.value.trim().toLowerCase();
    pecaDoPedido = pecas.find((x) => x.nome.toLowerCase() === nome) || null;
    if (freteAtual?.fonte === "real") simularFrete();
  });
  document.querySelector('#form-pedido [name="quantidade"]').addEventListener("change", () => { if (freteAtual?.fonte === "real") simularFrete(); });

  async function simularFrete() {
    const d = campoCep.value.replace(/\D/g, "");
    if (d.length !== 8) {
      caixaFrete.innerHTML = `<p class="frete-aviso">Digite os 8 números do CEP.</p>`;
      campoCep.focus();
      return;
    }
    const vez = (pedidoFrete += 1);
    caixaFrete.innerHTML = `<p class="frete-carregando">Calculando o frete…</p>`;
    let r;
    try {
      r = await F.simular({ sb, site, cep: d, peca: pecaDoPedido, quantidade: document.querySelector('#form-pedido [name="quantidade"]').value, lista: listaFrete() });
    } catch {
      if (vez !== pedidoFrete) return;
      freteAtual = null; freteEscolhido = null;
      caixaFrete.innerHTML = `<p class="frete-aviso">Não encontramos esse CEP. Confira os números ou toque em "Não sei meu CEP".</p>`;
      return;
    }
    if (vez !== pedidoFrete) return; // chegou uma consulta mais nova
    freteAtual = r;
    guardarCep(d);
    const cidade = document.querySelector('#form-pedido [name="cidade"]');
    const local = [r.endereco.bairro, `${r.endereco.cidade}/${r.endereco.uf}`].filter(Boolean).join(", ");
    if (!cidade.value.trim() || cidade.dataset.doCep === "1") { cidade.value = local; cidade.dataset.doCep = "1"; }
    const antes = freteEscolhido?.id;
    freteEscolhido = r.opcoes.find((o) => o.id === antes) || null;
    const fp = document.getElementById("form-pedido");
    if (fp.dataset.cepAnterior && fp.dataset.cepAnterior !== r.endereco.cep) { fp.endereco.value = ""; fp.bairro.value = ""; fp.numero.value = ""; fp.complemento.value = ""; }
    fp.dataset.cepAnterior = r.endereco.cep;
    mostrarEndereco();
    const enderecoHtml = `<p class="frete-endereco">${esc(local)}</p>`;
    if (!r.opcoes.length) {
      caixaFrete.innerHTML = enderecoHtml + `<p class="frete-aviso">Para esse endereço a gente calcula o frete junto com o orçamento, pelo WhatsApp.</p>`;
      return;
    }
    caixaFrete.innerHTML = enderecoHtml +
      `<div class="frete-opcoes" role="radiogroup" aria-label="Formas de entrega">${r.opcoes.map((o) => `
        <label class="frete-opcao">
          <input type="radio" name="frete-opcao" value="${esc(o.id)}" ${o.id === freteEscolhido?.id ? "checked" : ""}>
          <span class="frete-nome">${esc(o.nome)}<small data-prazo-opcao="${esc(o.id)}">${esc(F.prazoTotal(o, producao) || o.prazo)}</small></span>
          <span class="frete-valor">${o.valor > 0 ? brl(o.valor) : "Grátis"}</span>
        </label>`).join("")}</div>` +
      `<p class="frete-dica">${r.fonte === "real" ? "Valores dos Correios e transportadoras agora." : "Valor estimado."} Confirmamos o frete junto com o orçamento.</p>`;
  }
  // Endereço completo só quando vai pelos Correios/transportadora (não para retirada ou entrega em mãos)
  const vaiPorEnvio = () => !!freteEscolhido && !["retirada", "local"].includes(freteEscolhido.id);
  function mostrarEndereco() {
    const bloco = document.getElementById("frete-endereco-campos");
    bloco.hidden = !vaiPorEnvio();
    const f = document.getElementById("form-pedido");
    if (!bloco.hidden && freteAtual) {
      if (!f.endereco.value.trim()) f.endereco.value = freteAtual.endereco.rua || "";
      if (!f.bairro.value.trim()) f.bairro.value = freteAtual.endereco.bairro || "";
    }
  }
  caixaFrete.addEventListener("change", (e) => {
    if (e.target.name !== "frete-opcao") return;
    freteEscolhido = freteAtual?.opcoes.find((o) => o.id === e.target.value) || null;
    mostrarEndereco();
    if (vaiPorEnvio()) setTimeout(() => document.querySelector('#form-pedido [name="' + (document.querySelector('#form-pedido [name="endereco"]').value ? "numero" : "endereco") + '"]').focus(), 50);
  });
  document.querySelector('#form-pedido [name="cidade"]').addEventListener("input", (e) => (e.target.dataset.doCep = ""));

  document.getElementById("form-pedido").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    const f = new FormData(form);
    const v = (k) => String(f.get(k) || "").trim();
    const erro = document.getElementById("pedido-erro");
    const ok = document.getElementById("pedido-ok");
    const comCarrinho = carrinho.length > 0;
    if (comCarrinho && indiceMedidaIncompleta() >= 0) { conferirMedidas(); return; }
    const faltando = [!v("nome") && "seu nome", !comCarrinho && !v("peca") && "a peça ou ideia",
      vaiPorEnvio() && (!v("endereco") || !v("numero")) && "a rua e o número da entrega"].filter(Boolean);
    const emailRuim = v("email") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v("email"));
    if (faltando.length || emailRuim) {
      erro.textContent = faltando.length ? "Preencha " + faltando.join(" e ") + " para enviar." : "Confira o e-mail: parece que falta alguma coisa.";
      erro.hidden = false;
      form.querySelector(!v("nome") ? '[name="nome"]' : !comCarrinho && !v("peca") ? '[name="peca"]' : vaiPorEnvio() && !v("endereco") ? '[name="endereco"]' : vaiPorEnvio() && !v("numero") ? '[name="numero"]' : '[name="email"]').focus();
      return;
    }
    erro.hidden = true;
    // O WhatsApp abre sozinho no fim. No computador, reservamos a aba agora (no clique),
    // porque o navegador bloqueia abas abertas depois de uma espera. No celular, o app abre direto.
    const celular = matchMedia("(pointer: coarse)").matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    let aba = null;
    if (!celular) {
      try {
        aba = window.open("", "_blank");
        if (aba) aba.document.write('<!doctype html><meta charset="utf-8"><title>Abrindo o WhatsApp…</title><body style="margin:0;display:grid;place-items:center;height:100vh;background:#110628;color:#f6f2ff;font:600 18px system-ui,sans-serif">Registrando seu pedido e abrindo o WhatsApp…</body>');
      } catch { aba = null; }
    }
    const botao = document.getElementById("pedido-enviar");
    botao.disabled = true;
    botao.textContent = refs.length ? "Enviando imagens…" : "Enviando…";

    // Código curto pra vocês acharem o pedido depois: HPR-MMDD-XXXX
    const hoje = new Date();
    const letras = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    const sorteio = Array.from(crypto.getRandomValues(new Uint8Array(4)), (n) => letras[n % letras.length]).join("");
    const codigo = `HPR-${String(hoje.getMonth() + 1).padStart(2, "0")}${String(hoje.getDate()).padStart(2, "0")}-${sorteio}`;

    const caminhos = refs.length ? await enviarReferencias(codigo) : [];
    // Carrinho: cada item vira uma linha; sem carrinho, vale o campo livre (peça ou ideia)
    const itens = carrinho.map((i) => H.normalizar({ ...i, id: i.id === CHAVEIRO_AVULSO.id ? null : i.id, foto: pecaDe(i.id)?.foto, preco: i.medida ? null : pecaDe(i.id)?.preco, feito: 0 }));
    const nomePedido = (itens.length ? H.resumo(itens) : v("peca")).slice(0, 300);
    const detalhes = [
      `*Código:* ${codigo}`,
      itens.length
        ? `*Pedido (${H.unidades(itens)} ${H.unidades(itens) > 1 ? "peças" : "peça"}):*\n${itens.map((i) => `• ${i.qtd}× ${i.nome}${i.cor ? ` (${i.cor}${i.personalizacao ? `, letra ${C.fonteDe(i.personalizacao.fonte).nome}` : ""})` : ""}${i.medida ? ` — *medida personalizada:* ${H.textoMedida(i.medida)}` : ""}`).join("\n")}`
        : `*Pedido:* ${v("peca")}`,
      H.comMedida(itens) && `*Atenção:* tem peça com medida personalizada, então o orçamento passa por aprovação (muda o custo de produção).`,
      !itens.length && `*Quantidade:* ${v("quantidade") || "1"}`,
      !itens.length && v("cor") && `*Cor:* ${v("cor")}`,
      v("cidade") && `*Cidade/bairro:* ${v("cidade")}`,
      freteAtual && `*CEP:* ${freteAtual.endereco.cep}`,
      vaiPorEnvio() && `*Endereço:* ${v("endereco")}, ${v("numero")}${v("complemento") ? " – " + v("complemento") : ""}, ${v("bairro")} – ${freteAtual.endereco.cidade}/${freteAtual.endereco.uf}`,
      freteEscolhido && `*Entrega:* ${F.descreverOpcao(freteEscolhido)}${freteEscolhido.valor > 0 ? " (simulado no site)" : ""}`,
      comCarrinho && producao && `*Prazo estimado no site:* produção ${F.textoPrazo(0, producao)}${freteEscolhido && F.prazoTotal(freteEscolhido, producao) ? `; ${F.prazoTotal(freteEscolhido, producao)}` : ""}`,
      v("prazo") && `*Para quando:* ${v("prazo")}`,
      v("detalhes") && `*Detalhes:* ${v("detalhes")}`,
      caminhos.length && `*Imagens de referência:* ${caminhos.length} enviada${caminhos.length > 1 ? "s" : ""} pelo site`,
    ].filter(Boolean);
    const texto = [`Oi! Meu nome é ${v("nome")} e vi o site da HPR Print 3D.`, "", ...detalhes].join("\n");
    const pedido = {
      id: codigo,
      origem: "site",
      canal: "Site",
      status: "novo",
      cliente: v("nome").slice(0, 120),
      telefone: v("telefone").replace(/[^\d+ ()-]/g, "").slice(0, 30),
      email: v("email").toLowerCase().slice(0, 200) || null,
      cidade: v("cidade").slice(0, 160),
      cep: freteAtual?.endereco.cep || null,
      ...(vaiPorEnvio() ? {
        endereco: v("endereco").slice(0, 200), numero: v("numero").slice(0, 20), complemento: v("complemento").slice(0, 120) || null,
        bairro: v("bairro").slice(0, 120) || null, uf: freteAtual.endereco.uf,
      } : {}),
      envio: freteEscolhido ? `${freteEscolhido.nome}${freteEscolhido.prazo ? " · " + freteEscolhido.prazo : ""}`.slice(0, 160) : null,
      frete: freteEscolhido ? Math.round(freteEscolhido.valor * 100) / 100 : null,
      peca: nomePedido,
      quantidade: itens.length ? Math.min(10000, H.unidades(itens)) : Math.min(10000, Math.max(1, parseInt(v("quantidade"), 10) || 1)),
      cor: itens.length ? [...new Set(itens.map((i) => i.cor).filter(Boolean))].join(", ").slice(0, 120) : v("cor").slice(0, 120),
      itens,
      prazo: v("prazo").slice(0, 160),
      detalhes: v("detalhes").slice(0, 2000),
      mensagem: texto.slice(0, 4000),
      referencias: caminhos,
      historico: [{ status: "novo", em: new Date().toISOString() }],
      ...(cliente ? { cliente_id: cliente.id } : {}),
    };
    botao.textContent = "Registrando…";
    const gravado = await registrarPedido(pedido);
    if (gravado && pedido.email && window.HPR_EMAIL?.configurado(site.email)) {
      window.HPR_EMAIL.enviarEmailPedido({ ...site.email, whatsapp: site.whatsapp }, pedido, "novo").catch(() => {});
    }

    const link = `https://wa.me/${numeroZap()}?text=${encodeURIComponent(texto)}`;
    ok.innerHTML = `<strong>Pedido ${codigo} ${gravado ? "registrado" : "pronto"}!</strong> ` +
      (gravado && pedido.email ? `Você vai receber o andamento em ${esc(pedido.email)}. ` : "") +
      `Estamos abrindo o WhatsApp com a mensagem pronta, é só tocar em enviar. Se não abriu:<a class="botao botao-principal pedido-zap" href="${link}" target="_blank" rel="noopener">Abrir o WhatsApp com o pedido</a>`;
    ok.hidden = false;
    botao.textContent = "Enviar pedido";
    botao.disabled = false;
    ok.scrollIntoView({ block: "nearest", behavior: "smooth" });

    // Abre o WhatsApp com a mensagem pronta
    if (aba && !aba.closed) {
      aba.location.href = link;
    } else if (celular) {
      window.location.href = link;
    } else {
      window.open(link, "_blank", "noopener");
    }
    if (gravado) {
      form.reset();
      if (itens.length) { carrinho = []; editando = null; guardarCarrinho(); desenharCarrinho(); }
      refs.forEach((r) => URL.revokeObjectURL(r.url));
      refs = [];
      desenharRefs();
      if (cliente) { form.email.value = cliente.email || ""; form.nome.value = cliente.nome || ""; }
    }
  });

  // ---------- Destaques do Instagram ----------
  // Posts automáticos (data/instagram.json, atualizado 1x por dia). Sem eles, usa os links colados na oficina.
  async function desenharInstagram() {
    try {
      const r = await fetch("data/instagram.json" + semCache);
      if (r.ok) {
        const dados = await r.json();
        // Enquanto não houver um arquivo de logo próprio, usa a foto do perfil do Instagram
        if (dados.perfil?.foto && !document.querySelector(".marca-carretel[data-logo-fixo]")) {
          document.querySelectorAll(".marca-carretel").forEach((img) => { img.src = dados.perfil.foto; img.classList.add("marca-foto"); });
        }
        const posts = (dados.posts || []).filter((p) => p.imagem && /^https:\/\/(www\.)?instagram\.com\//.test(p.link)).slice(0, 6);
        if (posts.length) {
          document.getElementById("grade-insta").className = "grade-insta-auto";
          document.getElementById("grade-insta").innerHTML = posts
            .map((p) => `<a class="insta-post" href="${esc(p.link)}" target="_blank" rel="noopener">
              <img src="${esc(p.imagem)}" alt="${esc(p.legenda ? p.legenda.slice(0, 120) : "Post do Instagram da HPR Print 3D")}" loading="lazy">
              ${p.tipo === "VIDEO" ? `<span class="insta-tipo">Vídeo</span>` : ""}
              ${p.legenda ? `<span class="insta-legenda">${esc(p.legenda)}</span>` : ""}
            </a>`)
            .join("");
          document.getElementById("instagram").hidden = false;
          return;
        }
      }
    } catch {}
    desenharDestaquesManuais();
  }

  function desenharDestaquesManuais() {
    const links = (site.destaquesInstagram || [])
      .map((u) => String(u).trim())
      .map((u) => u.match(/^https:\/\/(www\.)?instagram\.com\/(p|reel|tv)\/([A-Za-z0-9_-]+)/))
      .filter(Boolean)
      .slice(0, 9);
    if (!links.length) return;
    document.getElementById("grade-insta").innerHTML = links
      .map((m) => `<div class="insta-item"><blockquote class="instagram-media" data-instgrm-permalink="https://www.instagram.com/${m[2]}/${m[3]}/" data-instgrm-version="14"><a href="https://www.instagram.com/${m[2]}/${m[3]}/" target="_blank" rel="noopener">Ver no Instagram</a></blockquote></div>`)
      .join("");
    document.getElementById("instagram").hidden = false;
    const s = document.createElement("script");
    s.async = true;
    s.src = "https://www.instagram.com/embed.js";
    document.body.appendChild(s);
  }

  // Dados vêm do Supabase; se ele não responder, usa os arquivos do próprio site como reserva.
  const semCache = "?v=" + Date.now();
  const lerSupabase = (caminho) =>
    fetch(`${sb.url}/rest/v1/${caminho}`, { headers: { apikey: sb.chave } }).then((r) => {
      if (!r.ok) throw new Error("supabase " + r.status);
      return r.json();
    });
  const reserva = (arquivo, padrao) => fetch(arquivo + semCache).then((r) => r.json()).catch(() => padrao);
  Promise.all([
    lerSupabase("ajustes?select=valor&chave=eq.site").then((l) => l[0]?.valor || reserva("data/site.json", {})).catch(() => reserva("data/site.json", {})),
    // Tenta com galeria, cores e características; se o banco ainda não tiver essas colunas, busca sem elas
    lerSupabase("pecas?select=id,nome,categoria,descricao,foto,fotos,preco,ativo,ordem,cores,caracteristicas&ativo=eq.true&order=ordem.asc,nome.asc")
      .catch(() => lerSupabase("pecas?select=id,nome,categoria,descricao,foto,preco,ativo,ordem,cores,caracteristicas&ativo=eq.true&order=ordem.asc,nome.asc"))
      .catch(() => lerSupabase("pecas?select=id,nome,categoria,descricao,foto,preco,ativo,ordem&ativo=eq.true&order=ordem.asc,nome.asc"))
      .catch(() => reserva("data/catalogo.json", [])),
  ]).then(([s, c]) => {
    site = s || {};
    pecas = (Array.isArray(c) ? c : []).filter((p) => p.ativo !== false).sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0));
    // Galeria: lista de fotos válidas; a capa é a primeira (ou a foto antiga, para peças de antes da galeria)
    pecas.forEach((p) => {
      const lista = (Array.isArray(p.fotos) ? p.fotos : []).filter((u) => typeof u === "string" && /^https?:\/\//.test(u));
      p.fotos = lista.length ? lista : p.foto ? [p.foto] : [];
      p.foto = p.fotos[0] || "";
    });
    document.querySelectorAll('[data-link="whatsapp"]').forEach((a) => (a.href = linkPedido()));
    document.querySelectorAll('[data-link="instagram"]').forEach((a) => (a.href = site.instagram || a.href));
    mostrarNatal();
    desenharAbertura();
    desenharFiltros();
    desenharGrade();
    prepararChaveiro();
    if (pecas.length) acertarCarrinho();
    desenharInstagram();
    const m = location.hash.match(/^#peca-(.+)$/);
    if (m) abrirDetalhe(decodeURIComponent(m[1]), false);
    else if (location.hash === "#carrinho") abrirCarrinho();
    // As peças chegaram e empurraram a página: volta para a seção pedida no endereço
    else if (/^#(chaveiro|pedido|como-pedir)$/.test(location.hash)) document.querySelector(location.hash).scrollIntoView();
  });
})();
