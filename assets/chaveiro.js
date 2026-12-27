// Chaveiro com nome: fontes, medidas e prévia. Usado pela loja (prévia ao vivo) e pelo gerador do arquivo de impressão,
// para o que o cliente vê e o que sai da impressora partirem dos mesmos números.
// Formato guardado no item do pedido:
//   personalizacao: { tipo: "chaveiro", nome, fonte, corBase: { nome, hex }, corNome: { nome, hex } }
(function (raiz) {
  // Arquivos em assets/fontes (licença OFL). O .ttf é para o gerador; a página usa o .woff2 do mesmo desenho, só com as letras aceitas.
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
    argolaEntra: 2,        // quanto a argola entra na base
    ponte: 5,              // largura das faixas da base que unem palavras, ponto e apóstrofo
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
      const face = new FontFace("chaveiro-" + f.id, `url(${f.arquivo.replace(".ttf", ".woff2")})`);
      document.fonts.add(face);
      carregadas.set(f.id, face.load().catch((e) => { carregadas.delete(f.id); document.fonts.delete(face); throw e; }));
    }
    return carregadas.get(f.id);
  }
  let tela;
  const contornos = new Map();
  // Contorno do nome em unidades da fonte (1 = corpo), com a origem no começo do nome, sobre a linha de base
  function contornoDe(nome, id) {
    const chave = id + "|" + nome;
    if (contornos.has(chave)) return contornos.get(chave);
    const E = 200, folga = 40; // pixels por corpo
    tela ||= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const fonte = `${E}px "chaveiro-${id}"`;
    tela.font = fonte;
    const m = tela.measureText(nome), x = tela.measureText("x");
    const ox = Math.ceil(m.actualBoundingBoxLeft) + folga, oy = Math.ceil(m.actualBoundingBoxAscent) + folga;
    const L = Math.max(1, ox + Math.ceil(m.actualBoundingBoxRight) + folga), A = Math.max(1, oy + Math.ceil(m.actualBoundingBoxDescent) + folga);
    tela.canvas.width = L; tela.canvas.height = A;
    tela.font = fonte;
    tela.fillText(nome, ox, oy);
    // Primeiro ponto pintado de cada linha: é onde a argola encosta
    const px = tela.getImageData(0, 0, L, A).data, bordas = [];
    for (let l = 0; l < A; l++) for (let c = 0; c < L; c++) if (px[(l * L + c) * 4 + 3] > 127) { bordas.push([(c - ox) / E, (l - oy) / E]); break; }
    const avanco = (t) => tela.measureText(t).width / E;
    // Pontes da base: sem elas, espaço, ponto, apóstrofo e acento de maiúscula deixariam pedaços soltos. [tipo, começo, fim]
    const pontes = [], solto = (c) => c === undefined || " .'-&".includes(c);
    const meio = (i) => (avanco(nome.slice(0, i)) + avanco(nome.slice(0, i + 1))) / 2;
    for (let i = 0, antes = -1; i < nome.length; i++) {
      if (nome[i] === "." && i) pontes.push(["pe", avanco(nome.slice(0, i - 1)), meio(i)]);
      if (nome[i] === "'") pontes.push(["alto", meio(i), meio(i)]);
      if (/[ÀÁÂÃÄÈÉÊËÌÍÎÏÑÒÓÔÕÖÙÚÛÜÝ]/.test(nome[i])) pontes.push(["acento", meio(i), meio(i)]);
      if (solto(nome[i])) continue;
      if (antes >= 0 && i - antes > 1) pontes.push(["meio", meio(antes), meio(i)]); // do meio de uma letra ao meio da outra
      antes = i;
    }
    const r = {
      esq: -m.actualBoundingBoxLeft / E, dir: m.actualBoundingBoxRight / E, sobe: m.actualBoundingBoxAscent / E, desce: m.actualBoundingBoxDescent / E,
      meio: x.actualBoundingBoxAscent / E / 2, bordas, pontes,
    };
    if (contornos.size > 200) contornos.clear();
    contornos.set(chave, r);
    return r;
  }
  // Medidas do chaveiro em mm, com a fonte já carregada. O gerador do arquivo usa esta mesma função no navegador.
  function medir(nome, fonte) {
    const id = fonteDe(fonte).id, em = contornoDe(nome, id), M = MEDIDAS;
    const montar = (corpo) => {
      const meio = -em.meio * corpo;
      // A argola vem da esquerda e para quando entra "argolaEntra" na base. Começa no meio da letra minúscula e só
      // sobe ou desce se ali entraria por baixo da letra (T, 7). Mesma regra de assets/chaveiro3d.js, que faz o arquivo.
      const D = M.argolaRaio + M.contorno - M.argolaEntra;
      const encostar = (y0) => em.bordas.reduce((menor, [x, y]) => {
        const dy = y * corpo - y0;
        return Math.abs(dy) < D ? Math.min(menor, x * corpo - Math.sqrt(D * D - dy * dy)) : menor;
      }, Infinity);
      const esquerda = Math.min(...em.bordas.filter(([, y]) => y <= 0).map(([x]) => x * corpo));
      let argolaX = Infinity, argolaY = meio;
      for (const sobe of [0, 2, -2, 4, 6, 8, 10]) {
        const x = encostar(meio - sobe);
        if (x < argolaX - 0.05) { argolaX = x; argolaY = meio - sobe; }
        if (x <= esquerda - M.argolaFuro) break;
      }
      if (!Number.isFinite(argolaX)) argolaX = em.esq * corpo - D;
      const esq = em.esq * corpo - M.contorno, dir = em.dir * corpo + M.contorno;
      return {
        familia: "chaveiro-" + id, corpo, esq, dir, topo: -em.sobe * corpo - M.contorno, base: em.desce * corpo + M.contorno, argolaX, argolaY,
        // Retângulos que fazem parte da base
        pontes: em.pontes.map(([tipo, a, b]) => (tipo === "alto"
          ? { x: a * corpo - M.ponte / 2, y: -0.65 * corpo, largura: M.ponte, altura: 0.65 * corpo + meio }
          : tipo === "acento" ? { x: a * corpo - M.ponte / 2, y: -0.85 * corpo, largura: M.ponte, altura: 0.3 * corpo }
          : { x: a * corpo, y: tipo === "pe" ? -M.ponte / 2 - 1 : meio - M.ponte / 2, largura: (b - a) * corpo, altura: M.ponte })),
        comprimento: dir - Math.min(esq, argolaX - M.argolaRaio),
      };
    };
    let r = montar(M.corpo);
    for (let i = 0; i < 6 && r.comprimento > M.comprimentoMax; i++) {
      const nominal = (em.dir - em.esq) * r.corpo;
      r = montar(r.corpo * (nominal - (r.comprimento - M.comprimentoMax) - 0.01) / nominal);
    }
    return r;
  }
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const corSegura = (c, padrao) => (/^#[0-9a-f]{3,8}$/i.test(c?.hex) ? c.hex : c?.hex === "transparente" ? "#e8e4f2" : padrao);

  // Desenho em SVG com 1 unidade = 1 mm. "folga" é o espaço em volta.
  function svg(p, { folga = 5, titulo } = {}) {
    const M = MEDIDAS, d = medir(p.nome, p.fonte);
    const x0 = Math.min(d.esq, d.argolaX - M.argolaRaio) - folga, x1 = d.dir + folga;
    const y0 = Math.min(d.topo, d.argolaY - M.argolaRaio) - folga, y1 = Math.max(d.base, d.argolaY + M.argolaRaio) + folga + 2;
    const base = corSegura(p.corBase, "#7a35ee"), letra = corSegura(p.corNome, "#f5f5f2");
    const texto = `font-family="${d.familia}" font-size="${d.corpo.toFixed(3)}"`;
    const anel = (M.argolaRaio + M.argolaFuro) / 2, grosso = M.argolaRaio - M.argolaFuro;
    const forma = (cor) => `<g fill="${cor}" stroke="${cor}" stroke-linejoin="round"><circle cx="${d.argolaX}" cy="${d.argolaY}" r="${anel}" fill="none" stroke-width="${grosso}"/>${d.pontes.map((q) => `<rect x="${q.x}" y="${q.y}" width="${q.largura}" height="${q.altura}" stroke="none"/>`).join("")}<text ${texto} stroke-width="${2 * M.contorno}">${esc(p.nome)}</text></g>`;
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
