// Simulador de frete: usado no formulário de pedido (vitrine) e em Frete e caixas (Oficina).
// Dois jeitos de calcular:
// 1. Tabela por região, com os valores que a loja define na oficina (funciona sempre);
// 2. Preço real do Melhor Envio (Correios, Jadlog, Loggi...), pela função "frete" do Supabase,
//    que guarda o token em segredo. Se ela falhar, o site volta para a tabela.
(function (raiz) {
  const REGIOES = [
    { id: "DF", nome: "DF e Goiás", ufs: ["DF", "GO"] },
    { id: "CO", nome: "Mato Grosso e MS", ufs: ["MT", "MS"] },
    { id: "SE", nome: "Sudeste", ufs: ["SP", "RJ", "MG", "ES"] },
    { id: "S", nome: "Sul", ufs: ["PR", "SC", "RS"] },
    { id: "NE", nome: "Nordeste", ufs: ["BA", "SE", "AL", "PE", "PB", "RN", "CE", "PI", "MA"] },
    { id: "N", nome: "Norte", ufs: ["AM", "PA", "AC", "RO", "RR", "AP", "TO"] },
  ];
  const PADRAO = {
    cepOrigem: "",
    ufsLocal: "DF, GO",
    retirada: { ativo: true, texto: "Retirar com a gente" },
    local: { ativo: false, valor: "", prazo: "", texto: "Entrega em mãos (motoboy)" },
    tabela: REGIOES.map((r) => ({ id: r.id, valor: "", prazo: "" })),
    pacote: { largura: 16, altura: 12, comprimento: 20, peso: 300 },
    caixas: [],     // caixas que a loja usa (medidas de dentro, em cm): { nome, comprimento, largura, altura }
    folgaPeso: 100, // gramas somadas sempre (embalagem, fita, papel): melhor sobrar que faltar
    folgaCm: 10,    // centímetros somados em cada medida quando a caixa é sob medida (espaço da embalagem)
    real: false,
  };
  const num = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : NaN; };
  const soDigitos = (t) => String(t || "").replace(/\D/g, "");
  const formatarCep = (c) => { const d = soDigitos(c); return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : d; };
  const brl = (v) => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

  function config(site) {
    const f = site?.frete || {};
    const tabela = REGIOES.map((r) => ({ id: r.id, valor: "", prazo: "", ...(f.tabela || []).find((t) => t.id === r.id) }));
    return {
      ...PADRAO, ...f,
      ufsLocal: /^\s*DF\s*$/i.test(f.ufsLocal || "") ? PADRAO.ufsLocal : f.ufsLocal ?? PADRAO.ufsLocal,
      retirada: { ...PADRAO.retirada, ...f.retirada },
      local: { ...PADRAO.local, ...f.local },
      pacote: { ...PADRAO.pacote, ...f.pacote },
      folgaPeso: f.folgaPeso === "" || f.folgaPeso == null || !(num(f.folgaPeso) >= 0) ? PADRAO.folgaPeso : num(f.folgaPeso),
      folgaCm: f.folgaCm === "" || f.folgaCm == null || !(num(f.folgaCm) >= 0) ? PADRAO.folgaCm : num(f.folgaCm),
      caixas: Array.isArray(f.caixas) ? f.caixas.filter(medidasCaixa) : [],
      tabela,
    };
  }
  // Quem salvou só "DF" antes da mudança passa a atender GO também (a loja fica no entorno do DF)
  const ufsLocal = (cfg) => String(/^\s*DF\s*$/i.test(cfg.ufsLocal || "") ? PADRAO.ufsLocal : cfg.ufsLocal || "").toUpperCase().split(/[^A-Z]+/).filter(Boolean);

  // Endereço pelo CEP (ViaCEP, gratuito)
  async function buscarCep(cep) {
    const d = soDigitos(cep);
    if (d.length !== 8) throw new Error("cep");
    const r = await fetch(`https://viacep.com.br/ws/${d}/json/`);
    const j = await r.json();
    if (!r.ok || j.erro) throw new Error("cep");
    return { cep: formatarCep(d), uf: j.uf, cidade: j.localidade, bairro: j.bairro || "", rua: j.logradouro || "" };
  }

  const textoPrazo = (min, max) => {
    min = Math.round(num(min)); max = Math.round(num(max));
    if (!(min > 0) && !(max > 0)) return "";
    if (min > 0 && max > 0 && max !== min) return `${min} a ${max} dias úteis`;
    const d = max > 0 ? max : min;
    return d > 1 ? `até ${d} dias úteis` : "em 1 dia útil";
  };

  // ---------- Produção + entrega ----------
  // Dias úteis para o pedido ficar pronto. Peça com prazo próprio usa o dela; as outras seguem o que a oficina escolheu:
  // "fixo" = o prazo da loja; "fila" = a conta do banco com a fila de hoje. Vale o maior prazo do carrinho.
  // null = não dá para estimar: sem prazo definido, banco fora do ar ou (na fila) peça sem tempo de impressão.
  const diasInteiros = (v) => { const n = Math.floor(num(v)); return n > 0 ? Math.min(365, n) : 0; };
  // Quem salvou só as horas, antes de existir o prazo fixo, continua na conta pela fila
  const modoPrazo = (site) => { const p = site?.producao || {}; return p.modo === "fixo" || p.modo === "fila" ? p.modo : num(p.horasDia) > 0 ? "fila" : "fixo"; };
  async function diasProducao(sb, site, itens) { // itens: [{ id, qtd, medida?, prazo? }]
    if (!itens.length || itens.some((i) => i.medida)) return null; // medida personalizada: prazo sob orçamento
    const proprios = itens.map((i) => diasInteiros(i.prazo));
    const resto = itens.filter((_, k) => !proprios[k]);
    let dias = Math.max(...proprios);
    if (resto.length) {
      const d = modoPrazo(site) === "fixo" ? diasInteiros(site?.producao?.diasFixos) : await diasPelaFila(sb, site, resto);
      if (!d) return null;
      dias = Math.max(dias, d);
    }
    return dias;
  }
  const prazos = new Map(); // guarda a resposta do banco por 5 minutos
  function diasPelaFila(sb, site, itens) {
    if (!sb?.url || !(num(site?.producao?.horasDia) > 0) || itens.length > 30 || itens.some((i) => !i.id)) return Promise.resolve(null);
    const corpo = JSON.stringify({ itens: itens.map((i) => ({ id: i.id, qtd: i.qtd })) });
    const salvo = prazos.get(corpo);
    if (salvo && Date.now() - salvo.em < 300000) return salvo.resposta;
    const resposta = fetch(`${sb.url}/rest/v1/rpc/prazo_producao`, {
      method: "POST", signal: AbortSignal.timeout?.(8000),
      headers: { "Content-Type": "application/json", apikey: sb.chave }, body: corpo,
    }).then((r) => { if (!r.ok) throw new Error("prazo " + r.status); return r.json(); })
      .then((j) => (num(j?.dias) > 0 ? num(j.dias) : null))
      .catch(() => { prazos.delete(corpo); return null; });
    prazos.set(corpo, { em: Date.now(), resposta });
    return resposta;
  }
  // Prazo total de uma forma de entrega. Sem prazo de entrega conhecido, fala só de quando fica pronto.
  function prazoTotal(o, producao) {
    if (!(producao > 0)) return "";
    if (o.id === "retirada") return `pronto para retirar em ${textoPrazo(0, producao).replace(/^em /, "")}`;
    const min = Math.max(0, num(o.dias?.[0]) || 0), max = Math.max(min, num(o.dias?.[1]) || 0);
    return max > 0 ? `chega em ${textoPrazo(min ? producao + min : 0, producao + max)}, com a produção` : "";
  }

  // Retirada e entrega local (só para quem está nos estados atendidos em mãos)
  function opcoesLocais(cfg, end) {
    const ops = [];
    const perto = !ufsLocal(cfg).length || ufsLocal(cfg).includes(end.uf);
    if (!perto) return ops;
    if (cfg.retirada.ativo) ops.push({ id: "retirada", nome: cfg.retirada.texto || "Retirar com a gente", valor: 0, prazo: "combinamos pelo WhatsApp" });
    if (cfg.local.ativo && num(cfg.local.valor) >= 0 && cfg.local.valor !== "")
      ops.push({ id: "local", nome: cfg.local.texto || "Entrega em mãos", valor: num(cfg.local.valor), prazo: cfg.local.prazo ? textoPrazo(0, cfg.local.prazo) : "combinamos pelo WhatsApp", dias: [0, cfg.local.prazo] });
    return ops;
  }

  // Estimativa pela tabela da loja
  function opcoesTabela(cfg, end) {
    const reg = REGIOES.find((r) => r.ufs.includes(end.uf));
    const linha = reg && cfg.tabela.find((t) => t.id === reg.id);
    if (!linha || linha.valor === "" || !(num(linha.valor) >= 0)) return [];
    return [{ id: "tabela-" + reg.id, nome: "Envio pelos Correios", valor: num(linha.valor), prazo: textoPrazo(0, linha.prazo), dias: [0, linha.prazo], estimado: true }];
  }

  // ---------- Caixa do pedido (um volume só) ----------
  // 1. Com caixas cadastradas na oficina: a menor em que tudo cabe de verdade (testa posições e rotações).
  // 2. Sem caixa cadastrada, ou se nenhuma servir: caixa sob medida, com as peças empilhadas e a folga uma vez só.
  // Peça sem medidas entra como o "pacote padrão". Peso = peças + folga de peso.
  const MAX_VOLUMES = 100; // acima disso, peças iguais são juntadas em pilhas para a conta não pesar
  const PAREDE = 1;        // a caixa é cadastrada por dentro; os Correios medem por fora
  const LADO_MAX = 100;    // maior lado aceito, medido por fora
  const crescente = (a, b) => a - b;

  function lerLinha(cfg, peca, quantidade) {
    const c = peca?.caracteristicas || {};
    const p = cfg.pacote;
    const qtd = Math.max(1, Math.min(10000, Math.round(num(quantidade)) || 1));
    const temMedidas = num(c.largura) > 0 && num(c.altura) > 0;
    const medidas = temMedidas
      ? [num(c.largura), num(c.altura), num(c.profundidade) > 0 ? num(c.profundidade) : num(c.largura)]
      : [num(p.altura), num(p.largura), num(p.comprimento)].map((x) => (x > 0 ? x : 12));
    return {
      temMedidas,
      medidas: medidas.sort(crescente),
      copias: temMedidas ? qtd : Math.min(qtd, 4), // sem medida, várias unidades costumam dividir o mesmo pacote
      peso: (num(c.peso) > 0 ? num(c.peso) : num(p.peso) > 0 ? num(p.peso) : 300) * qtd,
      valor: Math.max(20, (num(peca?.preco) || 0) * qtd),
    };
  }

  // Volumes para encaixar: cada peça ganha até 1 cm de proteção de cada lado (peça fina ganha menos)
  function volumes(linhas) {
    const total = linhas.reduce((s, l) => s + l.copias, 0);
    const porPilha = Math.max(1, Math.ceil(total / MAX_VOLUMES));
    const lista = [];
    for (const l of linhas) {
      const [a, b, c] = l.temMedidas ? l.medidas.map((m) => m + Math.min(2, m)) : l.medidas;
      for (let falta = l.copias; falta > 0; falta -= porPilha) lista.push([a * Math.min(porPilha, falta), b, c].sort(crescente));
    }
    return lista;
  }

  // Cabe tudo? Tenta colocar as peças em três ordens: por volume, pelo lado maior e pela base.
  // Não testa todas as combinações, então um encaixe muito justo pode ficar de fora (e a caixa sai maior, nunca menor).
  const ORDENS = [(m) => m[0] * m[1] * m[2], (m) => m[2], (m) => m[1] * m[2]];
  const cabe = (itens, dentro) => ORDENS.some((peso) => encaixa([...itens].sort((x, y) => peso(y) - peso(x)), dentro));

  // Coloca cada peça, na ordem recebida, no canto livre mais baixo
  function encaixa(itens, dentro) {
    const E = 1e-6;
    const vol = (m) => m[0] * m[1] * m[2];
    if (itens.reduce((s, m) => s + vol(m), 0) > vol(dentro) + E) return false;
    const postos = [];
    let cantos = [[0, 0, 0]];
    for (const [a, b, c] of itens) {
      const giros = [[c, b, a], [b, c, a], [c, a, b], [a, c, b], [b, a, c], [a, b, c]];
      let achou = null;
      for (const pt of cantos) {
        achou = giros.find((g) =>
          g.every((m, i) => pt[i] + m <= dentro[i] + E) &&
          !postos.some((o) => g.every((m, i) => pt[i] < o.pt[i] + o.g[i] - E && o.pt[i] < pt[i] + m - E)));
        if (achou) { postos.push({ pt, g: achou }); break; }
      }
      if (!achou) return false;
      const { pt, g } = postos.at(-1);
      cantos = cantos.filter((x) => x !== pt);
      for (let i = 0; i < 3; i++) cantos.push(pt.map((v, k) => (k === i ? v + g[i] : v)));
      cantos.sort((x, y) => x[2] - y[2] || x[1] - y[1] || x[0] - y[0]);
    }
    return true;
  }

  // Medidas de uma caixa cadastrada, da maior para a menor; null se faltar medida ou passar do limite dos Correios
  function medidasCaixa(c) {
    const m = [num(c?.comprimento), num(c?.largura), num(c?.altura)];
    return m.every((x) => x > 0 && x + PAREDE <= LADO_MAX) ? m.sort((a, b) => b - a) : null;
  }
  function escolherCaixa(cfg, linhas) {
    const opcoes = (cfg.caixas || [])
      .map((c) => ({ nome: c.nome, m: medidasCaixa(c) }))
      .filter((c) => c.m)
      .sort((a, b) => a.m[0] * a.m[1] * a.m[2] - b.m[0] * b.m[1] * b.m[2]);
    if (!opcoes.length) return null;
    const itens = volumes(linhas);
    return opcoes.find((c) => cabe(itens, c.m)) || null;
  }

  // Caixa sob medida: empilha tudo pela menor medida, usa a maior largura e o maior comprimento
  function sobMedida(cfg, linhas) {
    const folga = num(cfg.folgaCm) >= 0 ? num(cfg.folgaCm) : 10;
    const grupos = linhas.map((l) => {
      const [a, b, c] = l.medidas;
      return { m: [a * l.copias, b, c].sort(crescente), folga: l.temMedidas ? folga : 0 }; // o pacote padrão já é a caixa pronta
    });
    return [
      grupos.reduce((s, g) => s + g.m[0], 0) + Math.max(...grupos.map((g) => g.folga)),
      Math.max(...grupos.map((g) => g.m[1] + g.folga)),
      Math.max(...grupos.map((g) => g.m[2] + g.folga)),
    ];
  }

  // `lista`: [{ peca, quantidade }]. Respeita o mínimo dos Correios (16 × 11 × 2 cm).
  function caixaVarios(cfg, lista) {
    const linhas = lista.map(({ peca, quantidade }) => lerLinha(cfg, peca, quantidade));
    const pronta = escolherCaixa(cfg, linhas);
    const [altura, largura, comprimento] = (pronta ? pronta.m.map((x) => x + PAREDE) : sobMedida(cfg, linhas)).sort(crescente);
    const folgaPeso = num(cfg.folgaPeso) >= 0 ? num(cfg.folgaPeso) : 100;
    return {
      altura: Math.min(LADO_MAX, Math.max(2, Math.ceil(altura))),
      largura: Math.min(LADO_MAX, Math.max(11, Math.ceil(largura))),
      comprimento: Math.min(LADO_MAX, Math.max(16, Math.ceil(comprimento))),
      peso: Math.round(linhas.reduce((s, l) => s + l.peso, 0) + folgaPeso),
      valor: linhas.reduce((s, l) => s + l.valor, 0),
      origem: linhas.every((l) => l.temMedidas) ? "peca" : "padrao",
      nomeCaixa: pronta ? pronta.nome || `${pronta.m.map((x) => String(x).replace(".", ",")).join(" × ")} cm` : "",
      nenhumaServe: !pronta && (cfg.caixas || []).some(medidasCaixa),
    };
  }
  const caixa = (cfg, peca, quantidade) => caixaVarios(cfg, [{ peca, quantidade }]);

  // Peso que o Mercado Livre cobra, em kg: o maior entre o real e o cubado
  const pesoCobrado = (cx) => Math.max(cx.peso / 1000, (cx.altura * cx.largura * cx.comprimento) / 6000);

  // Correios, Jadlog e Loggi (pelo Melhor Envio): o volume só conta quando passa de 5 kg cubados
  function pesoTransportadora(cx) {
    const cubado = (cx.altura * cx.largura * cx.comprimento) / 6000;
    return cubado > 5 ? Math.max(cubado, cx.peso / 1000) : cx.peso / 1000;
  }
  // Formato que o Melhor Envio espera (um produto = a caixa inteira)
  function produtos(cfg, peca, quantidade, lista) {
    const cx = lista?.length ? caixaVarios(cfg, lista) : caixa(cfg, peca, quantidade);
    return [{ id: peca?.id || "pedido", width: cx.largura, height: cx.altura, length: cx.comprimento, weight: cx.peso / 1000, insurance_value: cx.valor, quantity: 1 }];
  }

  // Preço real pelo Melhor Envio (função "frete" no Supabase)
  async function cotarReal(sb, cfg, cepDestino, itens) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 12000);
    try {
      const r = await fetch(`${sb.url}/functions/v1/frete`, {
        method: "POST",
        signal: ctrl.signal,
        headers: { "Content-Type": "application/json", apikey: sb.chave },
        body: JSON.stringify({ origem: soDigitos(cfg.cepOrigem), destino: soDigitos(cepDestino), produtos: itens }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !Array.isArray(j.opcoes)) throw new Error(j.erro || "frete " + r.status);
      return j.opcoes.map((o) => ({
        id: "me-" + o.id, servico: o.id, empresa: o.empresa, nome: o.empresa && !o.nome.includes(o.empresa) ? `${o.nome} (${o.empresa})` : o.nome,
        valor: num(o.valor), prazo: textoPrazo(o.prazoMin, o.prazoMax), dias: [o.prazoMin, o.prazoMax],
      }));
    } finally { clearTimeout(t); }
  }

  // Tudo junto: endereço + opções. Nunca joga erro por causa do Melhor Envio.
  async function simular({ sb, site, cep, peca, quantidade, lista }) {
    const cfg = config(site);
    const end = await buscarCep(cep);
    let envio = [];
    let fonte = "tabela";
    if (cfg.real && sb?.url && soDigitos(cfg.cepOrigem).length === 8) {
      try { envio = await cotarReal(sb, cfg, end.cep, produtos(cfg, peca, quantidade, lista)); fonte = "real"; } catch { envio = []; }
    }
    if (!envio.length) { envio = opcoesTabela(cfg, end); fonte = "tabela"; }
    return { endereco: end, fonte, opcoes: [...opcoesLocais(cfg, end), ...envio] };
  }

  const descreverOpcao = (o) => `${o.nome} – ${o.valor > 0 ? brl(o.valor) : "grátis"}${o.prazo ? `, ${o.prazo}` : ""}`;

  raiz.HPR_FRETE = { REGIOES, PADRAO, config, buscarCep, simular, caixa, caixaVarios, medidasCaixa, pesoCobrado, pesoTransportadora, produtos, cotarReal, formatarCep, textoPrazo, diasProducao, diasInteiros, modoPrazo, prazoTotal, descreverOpcao, num };
})(window);
