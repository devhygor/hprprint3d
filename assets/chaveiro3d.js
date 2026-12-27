// Gera o arquivo de impressão do chaveiro com nome (3MF em duas cores e STL), tudo no navegador.
// Entrada: item.personalizacao = { tipo: "chaveiro", nome, fonte, corBase: { nome, hex }, corNome: { nome, hex } }.
// Fontes e medidas vêm de assets/chaveiro.js (window.HPR_CHAVEIRO), as mesmas da prévia que o cliente vê.
// Precisa do JSZip na página; as outras bibliotecas só são baixadas na primeira vez que alguém gera um arquivo.
(function (raiz) {
  const BIBLIOTECAS = [
    ["opentype", "https://cdn.jsdelivr.net/npm/opentype.js@1.3.4/dist/opentype.min.js"],
    ["ClipperLib", "https://cdn.jsdelivr.net/npm/clipper-lib@6.4.2/clipper.js"],
    ["earcut", "https://cdn.jsdelivr.net/npm/earcut@2.2.4/dist/earcut.min.js"],
  ];
  // Alturas em mm, múltiplas da camada de 0,2. A cor muda numa altura só: sem AMS, dá para trocar o filamento à mão ali.
  const ALTURA_BASE = 2.4;
  const ALTURA_NOME = 1.2;
  const MESA = 256; // mesa da A1, em mm
  const BORDA_MESA = 12;
  const ENTRE_PECAS = 5;
  const MICRON = 1000; // o Clipper trabalha com números inteiros: 1 mm = 1000

  const ehChaveiro = (item) => item?.personalizacao?.tipo === "chaveiro" && !!String(item.personalizacao.nome || "").trim();

  // ---------- Bibliotecas e fontes ----------
  const ESPERA = 20000; // internet travada: desiste, para o botão voltar e dar para tentar de novo
  const scripts = new Map();
  function carregarScript(global, url) {
    if (raiz[global]) return Promise.resolve();
    if (!scripts.has(url)) {
      scripts.set(url, new Promise((ok, falha) => {
        const s = document.createElement("script");
        s.src = url;
        s.onload = () => { clearTimeout(limite); ok(); };
        s.onerror = () => { clearTimeout(limite); scripts.delete(url); s.remove(); falha(new Error("não consegui baixar o gerador 3D. Confira a internet e tente de novo")); };
        const limite = setTimeout(s.onerror, ESPERA);
        document.head.append(s);
      }));
    }
    return scripts.get(url);
  }
  const fontes = new Map();
  function carregarFonte(id) {
    const f = raiz.HPR_CHAVEIRO.fonteDe(id); // sem fonte válida, a mesma que a prévia mostrou ao cliente
    id = f.id;
    if (!fontes.has(id)) {
      const p = fetch(f.arquivo, { signal: AbortSignal.timeout(ESPERA) }).catch(() => { throw new Error(`não consegui baixar a fonte ${f.nome}. Confira a internet e tente de novo`); }).then((r) => {
        if (!r.ok) throw new Error(`não consegui baixar a fonte ${f.nome}`);
        return r.arrayBuffer();
      }).then((b) => raiz.opentype.parse(b));
      p.catch(() => fontes.delete(id));
      fontes.set(id, p);
    }
    return fontes.get(id);
  }

  // ---------- Contorno (2D) ----------
  // Letras viram polígonos em micron, com Y para cima e a linha de base em Y = 0
  function poligonosDoNome(fonte, texto, corpo) {
    const polis = [];
    let atual = [], x = 0, y = 0;
    const ponto = (px, py) => atual.push({ X: Math.round(px * MICRON), Y: Math.round(-py * MICRON) });
    const PASSOS = 10;
    for (const c of fonte.getPath(texto, 0, 0, corpo, { kerning: true }).commands) {
      if (c.type === "M") { if (atual.length > 2) polis.push(atual); atual = []; ponto(c.x, c.y); }
      else if (c.type === "L") ponto(c.x, c.y);
      else if (c.type === "Q") for (let i = 1; i <= PASSOS; i++) {
        const t = i / PASSOS, u = 1 - t;
        ponto(u * u * x + 2 * u * t * c.x1 + t * t * c.x, u * u * y + 2 * u * t * c.y1 + t * t * c.y);
      }
      else if (c.type === "C") for (let i = 1; i <= PASSOS; i++) {
        const t = i / PASSOS, u = 1 - t;
        ponto(u ** 3 * x + 3 * u * u * t * c.x1 + 3 * u * t * t * c.x2 + t ** 3 * c.x, u ** 3 * y + 3 * u * u * t * c.y1 + 3 * u * t * t * c.y2 + t ** 3 * c.y);
      }
      if (c.type !== "Z") { x = c.x; y = c.y; }
    }
    if (atual.length > 2) polis.push(atual);
    return polis;
  }

  function unir(polis) {
    const C = raiz.ClipperLib;
    const c = new C.Clipper(C.Clipper.ioStrictlySimple);
    c.AddPaths(polis, C.PolyType.ptSubject, true);
    const saida = new C.Paths();
    c.Execute(C.ClipType.ctUnion, saida, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
    return C.Clipper.CleanPolygons(saida, 8).filter((p) => p.length > 2);
  }
  function crescer(polis, mm) {
    const C = raiz.ClipperLib;
    const o = new C.ClipperOffset(2, 0.01 * MICRON);
    o.AddPaths(polis, C.JoinType.jtRound, C.EndType.etClosedPolygon);
    const saida = new C.Paths();
    o.Execute(saida, mm * MICRON);
    return saida;
  }
  const externos = (polis) => polis.filter((p) => raiz.ClipperLib.Clipper.Orientation(p));
  const circulo = (cx, cy, r, n = 72) => Array.from({ length: n }, (_, i) => ({
    X: Math.round((cx + r * Math.cos((2 * Math.PI * i) / n)) * MICRON), Y: Math.round((cy + r * Math.sin((2 * Math.PI * i) / n)) * MICRON),
  }));
  function limites(polis) {
    const l = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const p of polis) for (const v of p) {
      l.x0 = Math.min(l.x0, v.X / MICRON); l.x1 = Math.max(l.x1, v.X / MICRON);
      l.y0 = Math.min(l.y0, v.Y / MICRON); l.y1 = Math.max(l.y1, v.Y / MICRON);
    }
    return l;
  }
  // Distância de um ponto até a letra mais próxima (mm)
  function distancia(polis, x, y) {
    let menor = Infinity;
    for (const p of polis) for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      const ax = a.X / MICRON, ay = a.Y / MICRON, dx = b.X / MICRON - ax, dy = b.Y / MICRON - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      menor = Math.min(menor, Math.hypot(x - ax - t * dx, y - ay - t * dy));
    }
    return menor;
  }

  // Encosta a argola no nome pela esquerda, sem o furo chegar nas letras. Começa na altura do meio da letra
  // minúscula e só sobe ou desce se ali ela entraria por baixo da letra (T, 7, F...).
  function lugarDaArgola(letras, meio, M) {
    const folga = M.contorno + M.argolaRaio - (M.argolaEntra ?? 2);
    const esquerda = Math.min(...letras.flatMap((p) => p.filter((v) => v.Y >= -MICRON).map((v) => v.X / MICRON)));
    const { x0 } = limites(letras);
    let melhor = null;
    for (const dy of [0, 2, -2, 4, 6, 8, 10]) {
      const y = meio + dy;
      let x = x0 - folga - 1;
      while (x < x0 + 40 && distancia(letras, x + 0.1, y) >= folga) x += 0.1;
      if (!melhor || x < melhor.x - 0.05) melhor = { x, y };
      if (x <= esquerda - M.argolaFuro) return { x, y };
    }
    return melhor;
  }

  function contorno(fonte, texto, M, engrossa = 0) {
    const montar = (corpo) => {
      let letras = unir(poligonosDoNome(fonte, texto, corpo));
      if (engrossa) letras = unir(crescer(letras, engrossa));
      if (!letras.length) throw new Error("o nome não tem nenhuma letra que dê para imprimir");
      const altX = (fonte.tables.os2?.sxHeight || fonte.unitsPerEm * 0.5) / fonte.unitsPerEm * corpo;
      const argola = lugarDaArgola(letras, altX / 2, M);
      const disco = circulo(argola.x, argola.y, M.argolaRaio);
      // Junta tudo numa base só. Espaço entre nomes, pingo do i e acento: fecha o vão até virar uma peça inteira.
      let fora;
      for (let vao = 1; ; vao += 0.5) {
        const cheia = unir([...externos(crescer(letras, M.contorno)), disco]);
        fora = externos(unir(externos(crescer(externos(crescer(cheia, vao)), -vao))));
        // Só serve se nenhuma emenda tiver menos de 2,4 mm: mais fina que isso ela quebra no uso
        if (fora.length === 1 && externos(crescer(fora, -1.2)).length === 1) break;
        if (vao > 15) throw new Error("não consegui juntar o nome numa base só");
      }
      return { letras, fora: fora[0], furo: circulo(argola.x, argola.y, M.argolaFuro, 48), corpo };
    };
    let c = montar(M.corpo);
    // Nome comprido: diminui só as letras até o chaveiro caber no comprimento máximo
    for (let i = 0; i < 6; i++) {
      const total = limites([c.fora]), nome = limites(c.letras);
      const comprimento = total.x1 - total.x0;
      if (comprimento <= M.comprimentoMax + 0.05) break;
      const resto = comprimento - (nome.x1 - nome.x0);
      c = montar(c.corpo * ((M.comprimentoMax - resto) / (nome.x1 - nome.x0)) * 0.9995);
    }
    return c;
  }

  // ---------- Malha (3D) ----------
  function novaMalha() {
    const v = [], t = [], indice = new Map();
    const ponto = (p, z) => {
      const k = `${p.X},${p.Y},${z}`;
      if (!indice.has(k)) { indice.set(k, v.length / 3); v.push(p.X / MICRON, p.Y / MICRON, z); }
      return indice.get(k);
    };
    // Tampa: o contorno de fora e os furos, virada para cima ou para baixo
    // O earcut descarta pontos alinhados (letras apoiadas na mesma linha têm vários) e a tampa deixaria de casar com a
    // parede. Por isso ele recebe os pontos com um desvio de até 0,4 micron; a malha usa os pontos certos.
    const desvio = (i) => ((Math.imul(i + 1, 2654435761) >>> 0) / 2 ** 32 - 0.5) * 0.8;
    const tampa = (fora, furos, z, cima) => {
      const pts = [fora, ...furos].flat();
      const inicio = [];
      let n = fora.length;
      for (const f of furos) { inicio.push(n); n += f.length; }
      const xy = pts.flatMap((p, i) => [p.X + desvio(2 * i), p.Y + desvio(2 * i + 1)]);
      const tri = raiz.earcut(xy, inicio);
      for (let i = 0; i < tri.length; i += 3) {
        const [a, b, c] = [tri[i], tri[i + 1], tri[i + 2]];
        const antiHorario = (xy[2 * b] - xy[2 * a]) * (xy[2 * c + 1] - xy[2 * a + 1]) - (xy[2 * b + 1] - xy[2 * a + 1]) * (xy[2 * c] - xy[2 * a]) > 0;
        const [q, r] = antiHorario === cima ? [b, c] : [c, b];
        t.push(ponto(pts[a], z), ponto(pts[q], z), ponto(pts[r], z));
      }
    };
    // Parede: o material fica à esquerda de quem percorre o contorno
    const parede = (poli, z0, z1) => {
      for (let i = 0; i < poli.length; i++) {
        const a = poli[i], b = poli[(i + 1) % poli.length];
        t.push(ponto(a, z0), ponto(b, z0), ponto(b, z1), ponto(a, z0), ponto(b, z1), ponto(a, z1));
      }
    };
    return { v, t, tampa, parede };
  }
  // Fechada = cada aresta é usada uma vez em cada sentido. Sem isso o fatiador pode pedir reparo.
  function fechada({ t }) {
    const arestas = new Map();
    for (let i = 0; i < t.length; i += 3)
      for (const [a, b] of [[t[i], t[i + 1]], [t[i + 1], t[i + 2]], [t[i + 2], t[i]]]) arestas.set(`${a}_${b}`, (arestas.get(`${a}_${b}`) || 0) + 1);
    for (const [k, n] of arestas) { const [a, b] = k.split("_"); if (n !== 1 || arestas.get(`${b}_${a}`) !== 1) return false; }
    return arestas.size > 0;
  }

  // Letras separadas em ilhas: [{ fora, furos }]
  function ilhas(polis) {
    const C = raiz.ClipperLib;
    const c = new C.Clipper(C.Clipper.ioStrictlySimple);
    c.AddPaths(polis, C.PolyType.ptSubject, true);
    const arvore = new C.PolyTree();
    c.Execute(C.ClipType.ctUnion, arvore, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
    return C.JS.PolyTreeToExPolygons(arvore).map((e) => ({ fora: e.outer, furos: e.holes }));
  }

  function malhas(c) {
    const orientar = (p, antiHorario) => (raiz.ClipperLib.Clipper.Orientation(p) === antiHorario ? p : [...p].reverse());
    const fora = orientar(c.fora, true), furo = orientar(c.furo, false);
    const letras = ilhas(c.letras).map((i) => ({ fora: orientar(i.fora, true), furos: i.furos.map((f) => orientar(f, false)) }));
    const topo = ALTURA_BASE + ALTURA_NOME;

    const base = novaMalha();
    base.tampa(fora, [furo], 0, false);
    base.tampa(fora, [furo], ALTURA_BASE, true);
    base.parede(fora, 0, ALTURA_BASE);
    base.parede(furo, 0, ALTURA_BASE);

    const nome = novaMalha();
    // Peça inteira num sólido só, para o STL
    const unica = novaMalha();
    unica.tampa(fora, [furo], 0, false);
    unica.parede(fora, 0, ALTURA_BASE);
    unica.parede(furo, 0, ALTURA_BASE);
    unica.tampa(fora, [furo, ...letras.map((l) => l.fora)], ALTURA_BASE, true);
    for (const l of letras) {
      nome.tampa(l.fora, l.furos, ALTURA_BASE, false);
      for (const m of [nome, unica]) {
        m.tampa(l.fora, l.furos, topo, true);
        for (const p of [l.fora, ...l.furos]) m.parede(p, ALTURA_BASE, topo);
      }
      for (const f of l.furos) unica.tampa(f, [], ALTURA_BASE, true); // miolo do a, e, o
    }
    return [base, nome, unica].every(fechada) ? { base, nome, unica } : null;
  }

  // ---------- Arquivos ----------
  const escXml = (t) => String(t ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));
  const n3 = (n) => String(Math.round(n * 1000) / 1000);
  // Cor escrita à mão chega sem hex, e o transparente não tem um: usa um tom só para enxergar na tela do fatiador
  const corHex = (cor, reserva) => {
    const hex = String(cor?.hex || "").toUpperCase();
    if (/^#([0-9A-F]{6}|[0-9A-F]{8})$/.test(hex)) return hex.slice(0, 7);
    if (/^#[0-9A-F]{3,4}$/.test(hex)) return "#" + [...hex.slice(1, 4)].map((d) => d + d).join("");
    return hex === "TRANSPARENTE" ? "#DCEBF2" : reserva;
  };

  // Em quantas colunas e linhas as cópias cabem na mesa
  function arrumar(tam, qtd) {
    const util = MESA - 2 * BORDA_MESA;
    const porLinha = Math.max(1, Math.floor((util + ENTRE_PECAS) / (tam.x + ENTRE_PECAS)));
    const linhas = Math.max(1, Math.floor((util + ENTRE_PECAS) / (tam.y + ENTRE_PECAS)));
    const cabem = porLinha * linhas;
    const n = Math.min(Math.max(1, qtd), cabem);
    const cols = Math.min(porLinha, n), lins = Math.ceil(n / porLinha);
    const x0 = (MESA - (cols * (tam.x + ENTRE_PECAS) - ENTRE_PECAS)) / 2, y0 = (MESA - (lins * (tam.y + ENTRE_PECAS) - ENTRE_PECAS)) / 2;
    return {
      cabem,
      posicoes: Array.from({ length: n }, (_, i) => ({ x: x0 + (i % porLinha) * (tam.x + ENTRE_PECAS), y: y0 + Math.floor(i / porLinha) * (tam.y + ENTRE_PECAS) })),
    };
  }

  function montar3mf(p, m, lim, posicoes) {
    const cores = [corHex(p.corBase, "#BDBDBD"), corHex(p.corNome, "#FFFFFF")];
    const mesmaCor = cores[0] === cores[1] && (p.corBase?.nome || "") === (p.corNome?.nome || "");
    const comCor = (rotulo, cor) => (cor?.nome ? `${rotulo} (${cor.nome})` : rotulo);
    const partes = [
      { id: 2, nome: comCor("Base", p.corBase), malha: m.base, cor: 0, filamento: 1 },
      { id: 3, nome: comCor("Nome", p.corNome), malha: m.nome, cor: mesmaCor ? 0 : 1, filamento: mesmaCor ? 1 : 2 },
    ];
    const titulo = `Chaveiro ${p.nome}`;
    const objeto = ({ id, nome, malha, cor }) => {
      const v = [], t = [];
      for (let i = 0; i < malha.v.length; i += 3) v.push(`<vertex x="${n3(malha.v[i] - lim.x0)}" y="${n3(malha.v[i + 1] - lim.y0)}" z="${n3(malha.v[i + 2])}"/>`);
      for (let i = 0; i < malha.t.length; i += 3) t.push(`<triangle v1="${malha.t[i]}" v2="${malha.t[i + 1]}" v3="${malha.t[i + 2]}"/>`);
      return `<object id="${id}" type="model" name="${escXml(nome)}" pid="1" pindex="${cor}"><mesh><vertices>${v.join("")}</vertices><triangles>${t.join("")}</triangles></mesh></object>`;
    };
    // Um objeto por cópia, para o fatiador poder mover cada uma
    const copias = posicoes.map((pos, i) => ({ ...pos, id: 10 + i }));
    const modelo = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="pt-BR" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">
<metadata name="Title">${escXml(titulo)}</metadata><metadata name="Application">HPR Print 3D</metadata>
<resources><m:colorgroup id="1">${cores.map((c) => `<m:color color="${c}FF"/>`).join("")}</m:colorgroup>
${partes.map(objeto).join("\n")}
${copias.map((c) => `<object id="${c.id}" type="model" name="${escXml(titulo)}"><components>${partes.map((x) => `<component objectid="${x.id}"/>`).join("")}</components></object>`).join("\n")}
</resources>
<build>${copias.map((c) => `<item objectid="${c.id}" transform="1 0 0 0 1 0 0 0 1 ${n3(c.x)} ${n3(c.y)} 0"/>`).join("")}</build>
</model>`;
    // Nome das partes e filamento de cada uma, no jeito que o Bambu Studio lê
    const config = `<?xml version="1.0" encoding="UTF-8"?>
<config>
${copias.map((c) => `<object id="${c.id}"><metadata key="name" value="${escXml(titulo)}"/><metadata key="extruder" value="1"/>${partes.map((x) => `<part id="${x.id}" subtype="normal_part"><metadata key="name" value="${escXml(x.nome)}"/><metadata key="extruder" value="${x.filamento}"/></part>`).join("")}</object>`).join("\n")}
</config>`;
    const zip = new raiz.JSZip();
    zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="config" ContentType="application/xml"/></Types>`);
    zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`);
    zip.file("3D/3dmodel.model", modelo);
    zip.file("Metadata/model_settings.config", config);
    return zip.generateAsync({ type: "blob", mimeType: "model/3mf", compression: "DEFLATE" });
  }

  function montarStl(m, lim) {
    const { v, t } = m.unica;
    const buf = new ArrayBuffer(84 + (t.length / 3) * 50);
    const d = new DataView(buf);
    d.setUint32(80, t.length / 3, true);
    let o = 84;
    for (let i = 0; i < t.length; i += 3) {
      const [a, b, c] = [t[i], t[i + 1], t[i + 2]].map((k) => [v[k * 3] - lim.x0, v[k * 3 + 1] - lim.y0, v[k * 3 + 2]]);
      const u = b.map((n, k) => n - a[k]), w = c.map((n, k) => n - a[k]);
      const normal = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const tam = Math.hypot(...normal) || 1;
      for (const n of [...normal.map((x) => x / tam), ...a, ...b, ...c]) { d.setFloat32(o, n, true); o += 4; }
      o += 2;
    }
    return new Blob([buf], { type: "model/stl" });
  }

  const paraArquivo = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase();

  // Baixa o que falta (bibliotecas e a fonte do item). Devolve a fonte.
  async function preparar(item) {
    await Promise.all(BIBLIOTECAS.map(([g, url]) => carregarScript(g, url)));
    return carregarFonte(item.personalizacao.fonte);
  }

  // gerar(item, { formato: "3mf" | "stl", qtd, pedido }) =>
  //   { blob, nome (do arquivo), qtd (cópias dentro dele), cabem (cópias por mesa), tamanho: { x, y, z } em mm }
  async function gerar(item, { formato = "3mf", qtd = 1, pedido = "" } = {}) {
    if (!ehChaveiro(item)) throw new Error("esse item não é um chaveiro com nome");
    const p = { ...item.personalizacao, nome: String(item.personalizacao.nome).trim() };
    const fonte = await preparar(item);
    const faltando = [...new Set([...p.nome].filter((l) => l.trim() && !fonte.charToGlyphIndex(l)))];
    if (faltando.length) throw new Error(`essa fonte não tem ${faltando.map((l) => `"${l}"`).join(", ")}`);
    // Duas letras que se tocam num ponto só deixam a malha com defeito: engrossar centésimos de milímetro junta as duas
    let c, m;
    for (const engrossa of [0, 0.03, 0.06, 0.1]) {
      c = contorno(fonte, p.nome, raiz.HPR_CHAVEIRO.MEDIDAS, engrossa);
      if ((m = malhas(c))) break;
    }
    if (!m) throw new Error("o desenho 3D desse nome saiu com defeito. Tente outra fonte");
    const lim = limites([c.fora]);
    const tamanho = { x: lim.x1 - lim.x0, y: lim.y1 - lim.y0, z: ALTURA_BASE + ALTURA_NOME };
    const mesa = arrumar(tamanho, qtd);
    const copias = formato === "stl" ? 1 : mesa.posicoes.length;
    const blob = formato === "stl" ? montarStl(m, lim) : await montar3mf(p, m, lim, mesa.posicoes);
    const nome = [pedido, "chaveiro", paraArquivo(p.nome) || "nome", copias > 1 ? `x${copias}` : ""].filter(Boolean).join("-") + `.${formato}`;
    return { blob, nome, qtd: copias, cabem: mesa.cabem, tamanho };
  }

  raiz.HPR_CHAVEIRO3D = { ehChaveiro, preparar, gerar, ALTURA_BASE, ALTURA_NOME };
})(typeof window !== "undefined" ? window : globalThis);
