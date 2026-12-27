// Oficina > Canais de venda: preço, taxas e o que sobra de cada peça no site, no Mercado Livre e na Shopee.
(function () {
  const O = window.Oficina;
  const P = window.Precificador;
  const H = window.HPR_ITENS;
  const { estado, $, brl, esc } = O;
  const CANAIS = [
    { id: "direta", nome: "Site", cor: "var(--canal-site)" },
    { id: "mercadolivre", nome: "Mercado Livre", cor: "#ffd100" },
    { id: "shopee", nome: "Shopee", cor: "#ee4d2d" },
  ];
  let escolhida = null;  // id da peça aberta
  let precos = {};       // preços digitados para testar nela
  let reais = {};        // comissão e envio consultados na conta do Mercado Livre: { "id da peça|preço": { comissao, envio } }

  const imposto = () => P.num(estado.config.impostoPct);
  const nomeCanal = (c) => `<span class="hoje-canal"><i style="--cor:${c.cor}"></i>${c.nome}</span>`;
  const classe = (v) => (v < 0 ? "neg" : "pos");

  // Preço de cada canal: no site, o da vitrine; nos outros, o sugerido pela margem
  function contasDe(peca) {
    const peso = O.pesoEnvio(peca);
    const r = P.precificar({ ...peca, pesoEnvio: peso }, estado.config);
    const vitrine = P.num(peca.precoVitrine, 0);
    return {
      custo: r.custo.total, peso,
      preco: (id) => (id === "direta" && vitrine > 0 ? vitrine : r.canais[id].sugerido),
      sobra: (id, preco) => {
        const tabela = P.analisar(preco, r.custo.total, estado.config.canais[id], imposto(), peso);
        const real = id === "mercadolivre" && reais[`${peca.id}|${preco}`];
        if (!real) return tabela;
        const taxas = real.comissao + real.envio + preco * imposto() / 100;
        return { ...tabela, real, taxas, lucro: preco - taxas - r.custo.total };
      },
      melhor: (id, preco) => P.precoMelhorAbaixo(preco, r.custo.total, estado.config.canais[id], imposto(), peso),
    };
  }

  function linhaCanal(c, conta) {
    const preco = precos[c.id] ?? conta.preco(c.id);
    const a = conta.sobra(c.id, preco);
    return `<td data-n="Taxas e envio" class="num">${brl(a.taxas)}${a.real ? `<small>${brl(a.real.comissao)} + envio ${brl(a.real.envio)}</small>` : ""}</td>
      <td data-n="Custo da peça" class="num">${brl(conta.custo)}</td>
      <td data-n="Sobra para vocês" class="num"><b class="${classe(a.lucro)}">${brl(a.lucro)}</b></td>`;
  }
  function avisosDe(conta) {
    return CANAIS.map((c) => {
      const preco = precos[c.id] ?? conta.preco(c.id);
      const m = preco > 0 && conta.melhor(c.id, preco);
      if (reais[`${escolhida}|${preco}`] && c.id === "mercadolivre") return ""; // a dica usa a tabela, que aqui já foi trocada pelo valor da conta
      return m ? `<p class="canais-aviso"><b>${c.nome}:</b> a ${brl(m.preco)} sobra ${brl(m.lucro)}, mais que os ${brl(conta.sobra(c.id, preco).lucro)} de ${brl(preco)}. As taxas sobem quando o preço passa desse valor.</p>` : "";
    }).join("");
  }

  function desenharPeca() {
    const peca = estado.pecas.find((p) => p.id === escolhida);
    const alvo = $("#canais-peca");
    if (!peca) { alvo.innerHTML = ""; return; }
    const conta = contasDe(peca);
    const c = peca.caracteristicas || {};
    const medidas = [c.largura, c.altura, c.profundidade].filter((x) => P.num(x) > 0).map((x) => String(x).replace(".", ","));
    const falta = [medidas.length < 2 && "medidas", !(P.num(c.peso) > 0) && "peso"].filter(Boolean).join(" e ");
    alvo.innerHTML = `<section class="painel canais-detalhe" aria-labelledby="canais-nome">
      <div class="canais-cabeca">
        ${peca.foto ? `<img src="${esc(H.miniatura(peca.foto))}" alt="">` : ""}
        <div><h2 class="titulo-painel" id="canais-nome">${esc(peca.nome)}</h2>
          <p class="apoio">${medidas.length > 1 ? `${esc(medidas.join(" × "))} cm. ` : ""}Envio contado como ${conta.peso.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} kg no Mercado Livre.</p></div>
        <button class="botao botao-contorno botao-pequeno" type="button" data-canais-editar="${esc(peca.id)}">Editar peça</button>
      </div>
      ${falta ? `<p class="dica alerta">Faltam ${falta} no cadastro: o custo de envio é uma estimativa.</p>` : ""}
      <table class="canais-tabela"><thead><tr><th>Canal</th><th class="num">Preço</th><th class="num">Taxas e envio</th><th class="num">Custo da peça</th><th class="num">Sobra para vocês</th></tr></thead>
        <tbody>${CANAIS.map((k) => {
          const preco = precos[k.id] ?? conta.preco(k.id);
          return `<tr data-canal="${k.id}"><th scope="row">${nomeCanal(k)}</th>
            <td data-n="Preço" class="num"><label class="campo canais-preco"><span class="sr">Preço em ${k.nome}, em reais</span><input type="number" step="0.01" min="0" inputmode="decimal" data-canais-preco="${k.id}" value="${Number.isFinite(preco) ? preco.toFixed(2) : ""}"></label></td>
            ${linhaCanal(k, conta)}</tr>`;
        }).join("")}</tbody></table>
      <div id="canais-avisos">${avisosDe(conta)}</div>
      <p class="dica">Mude um preço para testar. Isso não altera a vitrine nem os anúncios. <span id="canais-fonte"></span></p>
      <div id="ml-peca"></div>
    </section>`;
    O.ml?.desenharPeca(peca, () => precos.mercadolivre ?? conta.preco("mercadolivre"));
    consultarReal();
  }

  // Troca a estimativa do Mercado Livre pelo valor cobrado na conta da loja
  let espera;
  async function consultarReal() {
    const peca = estado.pecas.find((p) => p.id === escolhida);
    if (!peca || !O.ml?.conectado()) return;
    const conta = contasDe(peca);
    const preco = precos.mercadolivre ?? conta.preco("mercadolivre");
    if (!(preco > 0)) return;
    const chave = `${peca.id}|${preco}`;
    let falhou = false;
    if (!reais[chave]) {
      $("#canais-fonte").textContent = "Consultando as taxas na conta do Mercado Livre…";
      const r = await O.ml.custos(peca, preco).catch(() => null);
      if (r?.comissao != null && r?.envio != null) reais[chave] = r;
      else falhou = true;
    }
    // Enquanto consultava, a pessoa pode ter mudado de peça ou de preço
    if (escolhida !== peca.id || (precos.mercadolivre ?? conta.preco("mercadolivre")) !== preco) return;
    $("#canais-fonte").textContent = falhou ? "O Mercado Livre não informou as taxas agora; o valor dele é uma estimativa pela tabela." : "As taxas do Mercado Livre vieram da conta de vocês.";
    trocarLinha("mercadolivre");
  }
  function trocarLinha(id) {
    const conta = contasDe(estado.pecas.find((p) => p.id === escolhida));
    const linha = $(`#canais-peca tr[data-canal="${id}"]`);
    linha.querySelectorAll("td:not(:first-of-type)").forEach((td) => td.remove());
    linha.insertAdjacentHTML("beforeend", linhaCanal(CANAIS.find((c) => c.id === id), conta));
    $("#canais-avisos").innerHTML = avisosDe(conta);
  }

  function desenharLista() {
    const alvo = $("#canais-lista");
    if (!estado.pecas.length) {
      alvo.innerHTML = `<div class="vazio"><strong>Nenhuma peça cadastrada</strong>Cadastre uma peça para comparar os canais.<button class="botao botao-principal" type="button" data-ir="editor">Cadastrar peça</button></div>`;
      return;
    }
    const linhas = [...estado.pecas].sort((a, b) => String(a.nome).localeCompare(b.nome)).map((p) => {
      const conta = contasDe(p);
      return `<tr class="${p.id === escolhida ? "atual" : ""}">
        <th scope="row"><button type="button" class="canais-abre" data-canais-peca="${esc(p.id)}" ${p.id === escolhida ? 'aria-current="true"' : ""}>${p.foto ? `<img class="mini" src="${esc(H.miniatura(p.foto))}" alt="" loading="lazy">` : `<span class="mini"></span>`}<span>${esc(p.nome)}</span></button></th>
        ${CANAIS.map((c) => {
          const preco = conta.preco(c.id);
          const lucro = conta.sobra(c.id, preco).lucro;
          return `<td data-n="${c.nome}" class="num">${brl(preco)}<small class="${classe(lucro)}">sobra ${brl(lucro)}</small></td>`;
        }).join("")}
      </tr>`;
    }).join("");
    alvo.innerHTML = `<section class="painel"><h2 class="titulo-painel">Todas as peças</h2>
      <p class="dica">No site, o preço da vitrine. Nos outros, o preço que deixa a margem da aba Custos.</p>
      <table class="canais-tabela canais-todas"><thead><tr><th>Peça</th>${CANAIS.map((c) => `<th class="num">${c.nome}</th>`).join("")}</tr></thead><tbody>${linhas}</tbody></table></section>`;
  }

  $("#tela-canais").addEventListener("click", (e) => {
    const editar = e.target.closest("[data-canais-editar]");
    if (editar) { O.abrirEditor(editar.dataset.canaisEditar); return; }
    const b = e.target.closest("[data-canais-peca]");
    if (!b) return;
    escolhida = b.dataset.canaisPeca;
    precos = {};
    desenharPeca();
    desenharLista();
    $("#canais-peca").scrollIntoView({ block: "start", behavior: "smooth" });
  });
  // Testar um preço: atualiza só os números, sem redesenhar o campo que está sendo digitado
  $("#tela-canais").addEventListener("input", (e) => {
    const id = e.target.dataset.canaisPreco;
    if (!id) return;
    precos[id] = P.num(e.target.value, 0);
    trocarLinha(id);
    if (id !== "mercadolivre" || !O.ml?.conectado()) return;
    $("#canais-fonte").textContent = "";
    clearTimeout(espera);
    espera = setTimeout(consultarReal, 700);
  });

  O.ganchos.canais = () => {
    if (!estado.pecas.some((p) => p.id === escolhida)) escolhida = [...estado.pecas].sort((a, b) => String(a.nome).localeCompare(b.nome))[0]?.id || null;
    precos = {};
    reais = {};
    desenharPeca();
    desenharLista();
    O.ml?.abrirCanais(desenharPeca);
  };
})();
