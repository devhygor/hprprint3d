// Motor de precificação — usado pela área interna. Sem dependências; também roda no Node para testes.
(function (raiz) {
  // Mercado Livre: desde 02/03/2026 não há mais tarifa fixa. Toda venda paga um custo de envio que depende do
  // preço e do peso cobrado (o maior entre o real e o cubado). Produto novo, sem reputação ou reputação verde.
  // Conferido em 27/12/2026. Abaixo de R$ 19 o custo é limitado à metade do preço.
  const ENVIO_ML = {
    precoAte: [18.99, 48.99, 78.99, 99.99, 119.99, 149.99, 199.99, null],
    linhas: [ // [peso até (kg), custo em cada coluna de preço]
      [0.3, 5.65, 6.85, 8.15, 12.95, 14.95, 16.95, 19.05, 21.65],
      [0.5, 5.95, 6.95, 8.25, 13.85, 16.15, 18.15, 20.45, 23.25],
      [1, 6.05, 7.15, 8.45, 14.45, 16.85, 19.05, 21.35, 24.45],
      [1.5, 6.15, 7.35, 8.65, 14.75, 17.15, 19.45, 21.75, 25.45],
      [2, 6.25, 7.45, 8.75, 15.05, 17.65, 19.85, 22.25, 25.55],
      [3, 6.35, 8.65, 9.15, 16.45, 19.15, 21.65, 24.35, 27.05],
      [4, 6.45, 8.75, 9.75, 17.85, 20.75, 23.35, 26.35, 29.25],
      [5, 6.55, 8.85, 10.25, 19.75, 22.85, 26.05, 29.25, 32.45],
      [6, 6.65, 8.95, 10.35, 25.95, 29.15, 33.35, 36.45, 40.85],
      [7, 6.75, 9.05, 10.45, 27.55, 31.65, 36.75, 40.85, 45.25],
      [8, 6.85, 9.25, 10.55, 29.45, 34.35, 39.25, 44.15, 49.35],
      [9, 6.95, 9.35, 10.65, 30.25, 35.25, 40.35, 45.35, 50.75],
      [10, 7.05, 9.45, 10.85, 38.25, 45.05, 51.95, 58.75, 65.85],
      [11, 7.05, 9.65, 11.05, 41.65, 48.55, 55.45, 62.35, 69.35],
      [13, 7.15, 10.05, 11.45, 42.55, 49.75, 56.85, 63.85, 70.95],
      [15, 7.25, 10.25, 11.65, 45.55, 52.95, 60.55, 68.15, 75.65],
      [17, 7.35, 10.45, 11.85, 48.95, 56.55, 64.05, 71.35, 79.35],
      [20, 7.45, 10.65, 12.05, 55.15, 64.35, 73.55, 82.75, 91.95],
      [25, 7.65, 11.05, 12.25, 64.55, 75.75, 85.45, 96.25, 106.85],
      [30, 7.75, 11.25, 12.45, 66.45, 76.05, 86.25, 97.15, 107.85],
    ],
  };

  const CONFIG_PADRAO = {
    filamento: { precoRolo: 100, pesoRolo: 1000 },
    impressora: { modelo: "Bambu Lab A1", consumoKw: 0.12, tarifaKwh: 0.95, desgasteHora: 0.8 },
    falhaPct: 10,
    trabalho: { valorHora: 25, preparoHoras: 0.25 },
    embalagemPeca: 2,
    margemPct: 30,
    impostoPct: 0,
    arredondamento: "90", // "90" -> ,90 | "99" -> ,99 | "5" -> múltiplo de 5 | "nenhum"
    canais: {
      direta: { nome: "Venda direta (Pix)", faixas: [{ ate: null, comissaoPct: 0, fixo: 0 }], freteVendedor: 0 },
      shopee: {
        nome: "Shopee",
        faixas: [
          { ate: 7.99, comissaoPct: 50, fixo: 0 },
          { ate: 79.99, comissaoPct: 20, fixo: 4.5 }, // era 4,00 até 30/09/2026
          { ate: 99.99, comissaoPct: 14, fixo: 16 },
          { ate: 199.99, comissaoPct: 14, fixo: 20 },
          { ate: null, comissaoPct: 14, fixo: 26 },
        ],
        freteVendedor: 0,
      },
      mercadolivre: {
        nome: "Mercado Livre (clássico)",
        faixas: [{ ate: null, comissaoPct: 12, fixo: 0 }],
        freteVendedor: 0,
        envioPorPeso: true, // usa a tabela ENVIO_ML
      },
    },
  };

  const num = (v, p = 0) => {
    const n = typeof v === "string" ? parseFloat(v.replace(",", ".")) : Number(v);
    return Number.isFinite(n) ? n : p;
  };

  function mesclar(base, extra) {
    if (Array.isArray(base)) return Array.isArray(extra) ? extra : base;
    if (typeof base !== "object" || base === null) return extra === undefined ? base : extra;
    const out = { ...base };
    for (const k of Object.keys(extra || {})) out[k] = k in base ? mesclar(base[k], extra[k]) : extra[k];
    return out;
  }

  function arredondar(preco, modo) {
    if (!(preco > 0)) return preco;
    if (modo === "90" || modo === "99") {
      const cent = modo === "90" ? 0.9 : 0.99;
      let r = Math.floor(preco) + cent;
      if (r < preco - 1e-9) r += 1;
      return Math.round(r * 100) / 100;
    }
    if (modo === "5") return Math.ceil(preco / 5) * 5;
    return Math.ceil(preco * 100) / 100;
  }

  // Custo de produção de UMA peça.
  function custoPeca(peca, cfg) {
    cfg = mesclar(CONFIG_PADRAO, cfg || {});
    const qtd = Math.max(1, Math.round(num(peca.pecasPorImpressao, 1)));
    const horas = num(peca.horas) + num(peca.minutos) / 60;
    const gramas = num(peca.gramas);

    // Valor da própria peça, se preenchido; senão o padrão da aba Custos. 0 tira o item da conta.
    const valor = (campo, padrao) => (peca[campo] !== undefined && peca[campo] !== null && peca[campo] !== "" ? num(peca[campo]) : num(padrao));
    const precoRolo = valor("precoRolo", cfg.filamento.precoRolo);
    const desgasteHora = valor("desgasteHora", cfg.impressora.desgasteHora);
    const valorHora = valor("valorHora", cfg.trabalho.valorHora);
    const preparoHoras = valor("preparoMinutos", num(cfg.trabalho.preparoHoras) * 60) / 60;

    const filamento = (gramas / Math.max(1, num(cfg.filamento.pesoRolo, 1000))) * precoRolo;
    const energia = horas * num(cfg.impressora.consumoKw) * num(cfg.impressora.tarifaKwh);
    const desgaste = horas * desgasteHora;
    const falhaPct = valor("falhaPct", cfg.falhaPct);
    const falha = (filamento + energia + desgaste) * (falhaPct / 100);
    const preparo = preparoHoras * valorHora;

    const porImpressao = { filamento, energia, desgaste, falha, preparo };
    const lote = filamento + energia + desgaste + falha + preparo;

    const maoDeObra = (num(peca.trabalhoMinutos) / 60) * valorHora;
    const embalagem = valor("embalagem", cfg.embalagemPeca);
    const acabamento = num(peca.acabamento);
    const licenca = num(peca.licenca);
    const outros = num(peca.outros);

    const div = (v) => v / qtd;
    const itens = {
      filamento: div(filamento),
      energia: div(energia),
      desgaste: div(desgaste),
      falha: div(falha),
      maoDeObra: div(preparo) + maoDeObra,
      embalagem: embalagem + acabamento,
      licenca,
      outros,
    };
    const total = Object.values(itens).reduce((a, b) => a + b, 0);
    return { itens, total, quantidade: qtd, horas, gramas, porImpressao, lote };
  }

  // Config salva antes da mudança das taxas: quem estava nos valores antigos do site passa para os atuais.
  // Taxa que a loja mudou à mão fica como está, e `taxasAntigas` avisa para ela decidir.
  const FAIXAS_ANTIGAS = {
    shopee: [[7.99, 50, 0], [79.99, 20, 4], [99.99, 14, 16], [199.99, 14, 20], [null, 14, 26]],
    mercadolivre: [[78.99, null, 6.5], [null, null, 0]], // comissão livre: ela varia por categoria
  };
  const faixasIguais = (faixas, antigas) => Array.isArray(faixas) && faixas.length === antigas.length &&
    antigas.every(([ate, pct, fixo], i) => faixas[i].ate === ate && (pct === null || num(faixas[i].comissaoPct) === pct) && num(faixas[i].fixo) === fixo);
  const copiar = (o) => JSON.parse(JSON.stringify(o));

  function atualizarTaxas(salva) {
    const cfg = copiar(salva || {});
    const { shopee, mercadolivre: ml } = cfg.canais || {};
    if (shopee && faixasIguais(shopee.faixas, FAIXAS_ANTIGAS.shopee)) shopee.faixas = copiar(CONFIG_PADRAO.canais.shopee.faixas);
    if (ml?.faixas && ml.envioPorPeso === undefined) {
      const padrao = faixasIguais(ml.faixas, FAIXAS_ANTIGAS.mercadolivre) && num(ml.freteAcimaDe, 79) === 79 && num(ml.freteValor, 20) === 20;
      if (padrao) usarEnvioPorPeso(ml);
      else ml.envioPorPeso = false;
    }
    return cfg;
  }
  // Troca tarifa fixa + frete médio pela tabela de envio, mantendo a comissão que a loja usa
  function usarEnvioPorPeso(ml) {
    const pcts = ml.faixas.map((f) => num(f.comissaoPct));
    ml.faixas = pcts.every((p) => p === pcts[0])
      ? [{ ate: null, comissaoPct: pcts[0], fixo: 0 }]
      : ml.faixas.map((f) => ({ ...f, fixo: 0 }));
    ml.envioPorPeso = true;
    delete ml.freteAcimaDe;
    delete ml.freteValor;
  }
  const taxasAntigas = (cfg) => ({
    shopee: (cfg.canais.shopee.faixas || []).some((f) => f.ate === 79.99 && num(f.fixo) === 4),
    mercadolivre: !cfg.canais.mercadolivre.envioPorPeso,
  });
  function usarTaxasAtuais(cfg) {
    const antigas = taxasAntigas(cfg);
    if (antigas.shopee) cfg.canais.shopee.faixas = copiar(CONFIG_PADRAO.canais.shopee.faixas);
    if (antigas.mercadolivre) usarEnvioPorPeso(cfg.canais.mercadolivre);
  }

  // Quanto o vendedor paga de envio numa venda por esse preço
  function envioDoCanal(canal, preco, pesoKg) {
    let envio = num(canal.freteVendedor);
    if (canal.envioPorPeso) {
      const linha = ENVIO_ML.linhas.find(([ate]) => pesoKg <= ate + 1e-9) || ENVIO_ML.linhas.at(-1);
      const col = ENVIO_ML.precoAte.findIndex((ate) => ate == null || preco <= ate + 1e-9);
      envio += col === 0 ? Math.min(linha[1], preco / 2) : linha[col + 1];
    } else if (canal.freteAcimaDe && preco >= canal.freteAcimaDe) envio += num(canal.freteValor);
    return envio;
  }
  const faixaDoPreco = (canal, preco) => (canal.faixas || []).find((f) => f.ate == null || preco <= f.ate + 1e-9) || { comissaoPct: 0, fixo: 0 };

  // Menor preço, acima de `piso`, que deixa a margem pedida. Divide os preços em trechos onde as taxas não
  // mudam e resolve cada um: preço = (custo + fixo + envio) / (1 - margem - imposto - comissão).
  function menorPreco(custo, canal, margemPct, impostoPct, pesoKg, piso = 0) {
    const limites = (canal.faixas || []).map((f) => f.ate);
    if (canal.envioPorPeso) limites.push(...ENVIO_ML.precoAte);
    else if (canal.freteAcimaDe) limites.push(Math.round((canal.freteAcimaDe - 0.01) * 100) / 100);
    const tetos = [...new Set(limites.filter((l) => l != null && l > piso))].sort((a, b) => a - b).concat(Infinity);
    for (const teto of tetos) {
      const inicio = piso > 0 ? piso + 0.01 : 0;
      const amostra = teto === Infinity ? piso + 1 : teto; // qualquer preço do trecho tem as mesmas taxas
      const f = faixaDoPreco(canal, amostra);
      const den = 1 - (margemPct + impostoPct + num(f.comissaoPct)) / 100;
      const base = custo + num(f.fixo) + num(canal.freteVendedor);
      const envio = envioDoCanal(canal, amostra, pesoKg) - num(canal.freteVendedor);
      let p = den > 0 ? (base + envio) / den : NaN;
      // Mercado Livre abaixo de R$ 19: o envio é no máximo metade do preço
      if (canal.envioPorPeso && teto <= ENVIO_ML.precoAte[0] && den > 0.5 && base / (den - 0.5) <= envio * 2) p = base / (den - 0.5);
      if (p <= teto + 1e-9) return Math.max(p, inicio);
      piso = teto;
    }
    return NaN;
  }

  function precoNoCanal(custo, canal, margemPct, impostoPct, modoArred, pesoKg) {
    const bruto = menorPreco(custo, canal, margemPct, impostoPct, pesoKg);
    const minimo = menorPreco(custo, canal, 0, impostoPct, pesoKg);
    // Arredondar pode empurrar o preço para uma faixa mais cara (R$ 79,95 vira 80,90 na Shopee): procura de novo
    let sugerido = arredondar(bruto, modoArred);
    for (let i = 0; i < 10 && analisar(sugerido, custo, canal, impostoPct, pesoKg).margemReal < margemPct - 0.01; i++)
      sugerido = arredondar(menorPreco(custo, canal, margemPct, impostoPct, pesoKg, sugerido), modoArred);
    return { bruto, minimo, sugerido, ...analisar(sugerido, custo, canal, impostoPct, pesoKg) };
  }

  // Dado um preço de venda, mostra quanto sobra.
  function analisar(preco, custo, canal, impostoPct, pesoKg = 0.3) {
    if (!(preco > 0)) return { taxas: NaN, envio: NaN, recebe: NaN, lucro: NaN, margemReal: NaN };
    const faixa = faixaDoPreco(canal, preco);
    const envio = envioDoCanal(canal, preco, pesoKg);
    const taxas = preco * (num(faixa.comissaoPct) + impostoPct) / 100 + num(faixa.fixo) + envio;
    const recebe = preco - taxas;
    const lucro = recebe - custo;
    return { taxas, envio, recebe, lucro, margemReal: (lucro / preco) * 100 };
  }

  // Existe preço menor em que sobra mais? Acontece logo depois de uma virada de faixa (R$ 85 na Shopee sobra menos que R$ 79,99).
  function precoMelhorAbaixo(preco, custo, canal, impostoPct, pesoKg) {
    const atual = analisar(preco, custo, canal, impostoPct, pesoKg);
    const viradas = (canal.faixas || []).map((f) => f.ate);
    if (canal.envioPorPeso) viradas.push(...ENVIO_ML.precoAte);
    else if (canal.freteAcimaDe) viradas.push(canal.freteAcimaDe - 0.01);
    return viradas
      .filter((v) => v != null && v < preco)
      .map((v) => ({ preco: v, ...analisar(v, custo, canal, impostoPct, pesoKg) }))
      .filter((a) => a.lucro > atual.lucro + 0.01)
      .sort((a, b) => b.lucro - a.lucro)[0] || null;
  }

  function precificar(peca, cfg) {
    cfg = mesclar(CONFIG_PADRAO, cfg || {});
    const custo = custoPeca(peca, cfg);
    const margem = peca.margemPct !== undefined && peca.margemPct !== "" ? num(peca.margemPct) : num(cfg.margemPct);
    // Peso cobrado no envio (kg). Quem chama calcula pela caixa; sem ele, peso da peça + 100 g de embalagem.
    const pesoEnvio = num(peca.pesoEnvio) > 0 ? num(peca.pesoEnvio) : (num(peca.gramas) / custo.quantidade + 100) / 1000;
    const canais = {};
    for (const [id, canal] of Object.entries(cfg.canais)) {
      canais[id] = { nome: canal.nome, ...precoNoCanal(custo.total, canal, margem, num(cfg.impostoPct), cfg.arredondamento, pesoEnvio) };
    }
    return { custo, margem, pesoEnvio, canais };
  }

  const api = { CONFIG_PADRAO, ENVIO_ML, atualizarTaxas, taxasAntigas, usarTaxasAtuais, custoPeca, precificar, analisar, precoMelhorAbaixo, arredondar, mesclar, num };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else raiz.Precificador = api;
})(typeof window !== "undefined" ? window : globalThis);
