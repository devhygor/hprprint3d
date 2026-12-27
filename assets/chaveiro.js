// Chaveiro com nome: fontes, medidas e prévia. Usado pela loja (prévia ao vivo) e pelo gerador do arquivo de impressão,
// para o que o cliente vê e o que sai da impressora partirem dos mesmos números.
// Formato guardado no item do pedido:
//   personalizacao: { tipo: "chaveiro", nome, fonte, corBase: { nome, hex }, corNome: { nome, hex } }
(function (raiz) {
  // Arquivos em assets/fontes (licença OFL)
  const FONTES = [
    { id: "pacifico", nome: "Cursiva", arquivo: "assets/fontes/Pacifico-Regular.ttf" },
    { id: "lobster", nome: "Elegante", arquivo: "assets/fontes/Lobster-Regular.ttf" },
    { id: "titan", nome: "Divertida", arquivo: "assets/fontes/TitanOne-Regular.ttf" },
    { id: "poppins", nome: "Reta", arquivo: "assets/fontes/Poppins-Bold.ttf" },
  ];
  // Em milímetros
  const MEDIDAS = {
    corpo: 24,             // tamanho da fonte (1 em)
    contorno: 2.4,         // quanto a base passa do nome
    argolaRaio: 5.5,       // argola à esquerda, no meio da altura da letra "x"
    argolaFuro: 2.75,
    comprimentoMax: 100,   // acima disso o corpo da fonte diminui; contorno e argola não
  };
  const MAX_LETRAS = 14;
  // Cores usadas quando a peça não tem cores cadastradas
  const CORES = [
    { nome: "Branco", hex: "#f5f5f2" }, { nome: "Preto", hex: "#1b1b1f" }, { nome: "Rosa", hex: "#e2559b" }, { nome: "Vermelho", hex: "#d7263d" },
    { nome: "Azul", hex: "#1f5fd6" }, { nome: "Verde", hex: "#1f9d55" }, { nome: "Amarelo", hex: "#f7c815" }, { nome: "Roxo", hex: "#7a35ee" },
  ];

  const fonteDe = (id) => FONTES.find((f) => f.id === id) || FONTES[0];
  // Só o que as quatro fontes desenham: letras com acento, números, espaço e & . - '
  const limpar = (texto) => String(texto ?? "").normalize("NFC").replace(/[’´`]/g, "'").replace(/[^A-Za-zÀ-ÖØ-öø-ÿ0-9 &.'-]/g, "")
    .replace(/\s+/g, " ").replace(/^ /, "").slice(0, MAX_LETRAS);

  // Texto da cor no item do pedido
  const textoCor = (p) => [p.corNome.nome && `Nome ${p.corNome.nome}`, p.corBase.nome && `base ${p.corBase.nome}`].filter(Boolean).join(", ");

  // ---------- Prévia (só no navegador) ----------
  const carregadas = new Map();
  function carregarFonte(id) {
    const f = fonteDe(id);
    if (!carregadas.has(f.id)) {
      const face = new FontFace("chaveiro-" + f.id, `url(${f.arquivo})`);
      document.fonts.add(face);
      carregadas.set(f.id, face.load().catch((e) => { carregadas.delete(f.id); document.fonts.delete(face); throw e; }));
    }
    return carregadas.get(f.id);
  }
  let tela;
  // Mede com a fonte já carregada. Devolve tudo em mm, com a origem no começo do nome, sobre a linha de base.
  function medir(nome, fonte) {
    tela ||= document.createElement("canvas").getContext("2d");
    const familia = "chaveiro-" + fonteDe(fonte).id;
    tela.font = `1000px "${familia}"`;
    const m = tela.measureText(nome), x = tela.measureText("x");
    const M = MEDIDAS;
    const em = { esq: -m.actualBoundingBoxLeft / 1000, dir: m.actualBoundingBoxRight / 1000, sobe: m.actualBoundingBoxAscent / 1000, desce: m.actualBoundingBoxDescent / 1000, meio: x.actualBoundingBoxAscent / 2000 };
    // Comprimento = nome + contorno dos dois lados + a argola, que entra 1 mm na base
    const fixo = 2 * M.contorno + 2 * M.argolaRaio - 1;
    const corpo = Math.min(M.corpo, (M.comprimentoMax - fixo) / Math.max(0.01, em.dir - em.esq));
    const esq = em.esq * corpo - M.contorno, dir = em.dir * corpo + M.contorno;
    return {
      familia, corpo, esq, dir, topo: -em.sobe * corpo - M.contorno, base: em.desce * corpo + M.contorno,
      argolaX: esq + 1 - M.argolaRaio, argolaY: -em.meio * corpo,
      comprimento: (em.dir - em.esq) * corpo + fixo,
    };
  }
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const corSegura = (c, padrao) => (/^#[0-9a-f]{3,8}$/i.test(c?.hex) ? c.hex : c?.hex === "transparente" ? "#e8e4f2" : padrao);

  // Desenho em SVG com 1 unidade = 1 mm. "folga" é o espaço em volta.
  function svg(p, { folga = 5, titulo } = {}) {
    const M = MEDIDAS, d = medir(p.nome, p.fonte);
    const x0 = d.argolaX - M.argolaRaio - folga, x1 = d.dir + folga;
    const y0 = Math.min(d.topo, d.argolaY - M.argolaRaio) - folga, y1 = Math.max(d.base, d.argolaY + M.argolaRaio) + folga + 2;
    const base = corSegura(p.corBase, "#7a35ee"), letra = corSegura(p.corNome, "#f5f5f2");
    const texto = `font-family="${d.familia}" font-size="${d.corpo.toFixed(3)}"`;
    const anel = (M.argolaRaio + M.argolaFuro) / 2, grosso = M.argolaRaio - M.argolaFuro;
    const forma = (cor) => `<g fill="${cor}" stroke="${cor}" stroke-linejoin="round"><circle cx="${d.argolaX}" cy="${d.argolaY}" r="${anel}" fill="none" stroke-width="${grosso}"/><text ${texto} stroke-width="${2 * M.contorno}">${esc(p.nome)}</text></g>`;
    return `<svg viewBox="${[x0, y0, x1 - x0, y1 - y0].map((n) => n.toFixed(2)).join(" ")}" role="img" aria-label="${esc(titulo || `Prévia do chaveiro com o nome ${p.nome}`)}">
      <g transform="translate(0.9 2)" opacity=".28">${forma("#000000")}</g>
      <g transform="translate(0 1.1)">${forma(base)}<g opacity=".35">${forma("#000000")}</g></g>
      ${forma(base)}
      <text ${texto} transform="translate(0 0.7)" fill="#000000" opacity=".3">${esc(p.nome)}</text>
      <text ${texto} fill="${letra}">${esc(p.nome)}</text>
    </svg>`;
  }

  raiz.HPR_CHAVEIRO = { FONTES, MEDIDAS, MAX_LETRAS, CORES, limpar, textoCor, fonteDe, carregarFonte, medir, svg };
})(typeof window !== "undefined" ? window : globalThis);
