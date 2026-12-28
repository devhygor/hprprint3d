// Oficina > Frete e caixas: simulador de pedido, caixas, tabela por região, retirada, entrega em mãos e Melhor Envio.
(function () {
  const O = window.Oficina;
  const F = window.HPR_FRETE;
  const { estado, $, esc, brl, avisar, erroLegivel } = O;

  // ---------- Remetente (ajuste "remetente": só a equipe lê) ----------
  const CAMPOS_REM = ["nome", "cpf", "telefone", "email", "cep", "cidade", "uf", "endereco", "numero", "complemento", "bairro"];
  async function carregarRemetente() {
    const { data } = await O.db.from("ajustes").select("valor").eq("chave", "remetente").maybeSingle();
    estado.remetente = data?.valor || {};
    const r = estado.remetente;
    for (const k of CAMPOS_REM) $("#lr-" + k).value = r[k] || "";
    if (!r.cep) $("#lr-cep").value = F.formatarCep(F.config(estado.site).cepOrigem);
    if (!r.email) $("#lr-email").value = estado.usuario || "";
  }
  const lerRemetente = () => Object.fromEntries(CAMPOS_REM.map((k) => [k, $("#lr-" + k).value.trim()]));
  $("#lr-cep").addEventListener("input", async (e) => {
    const d = e.target.value.replace(/\D/g, "").slice(0, 8);
    e.target.value = d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
    if (d.length !== 8) return;
    try {
      const end = await F.buscarCep(d);
      $("#lr-cidade").value = end.cidade; $("#lr-uf").value = end.uf;
      if (!$("#lr-endereco").value) $("#lr-endereco").value = end.rua;
      if (!$("#lr-bairro").value) $("#lr-bairro").value = end.bairro;
    } catch {}
  });

  // ---------- Caixas que a loja usa ----------
  const MEDIDAS = [["comprimento", "Comprimento"], ["largura", "Largura"], ["altura", "Altura"]];
  function linhaCaixa(c = {}) {
    const li = document.createElement("li");
    li.className = "cx-linha";
    li.innerHTML = `<label class="campo cx-nome">Nome<input data-cx="nome" maxlength="30" autocomplete="off" placeholder="ex.: Média" value="${esc(c.nome || "")}"></label>
      <button type="button" class="botao botao-contorno botao-pequeno cx-tirar">Remover</button>` +
      MEDIDAS.map(([k, nome]) => `<label class="campo">${nome}<input data-cx="${k}" type="number" min="1" max="99" step="0.5" inputmode="decimal" value="${esc(c[k] ?? "")}"></label>`).join("");
    $("#lf-caixas").append(li);
    return li;
  }
  const atualizarCaixas = () => { $("#lf-sem-caixas").hidden = !!$("#lf-caixas").children.length; };
  const lerCaixas = () => [...$("#lf-caixas").children].map((li) => {
    const v = (k) => li.querySelector(`[data-cx="${k}"]`).value.trim();
    return { nome: v("nome"), ...Object.fromEntries(MEDIDAS.map(([k]) => [k, v(k) === "" ? "" : Number(v(k))])) };
  });
  $("#lf-add-caixa").addEventListener("click", () => { linhaCaixa().querySelector("input").focus(); atualizarCaixas(); });
  $("#lf-caixas").addEventListener("click", (e) => {
    const b = e.target.closest(".cx-tirar");
    if (!b) return;
    b.closest("li").remove();
    atualizarCaixas();
    simularCaixa();
    $("#lf-add-caixa").focus();
  });

  // ---------- Prazo de produção ----------
  let filaHoras = null; // horas que faltam imprimir; null = ainda não sei
  let erroFila = "";
  const lerProducao = () => ({ modo: $("#lp-modo").value, diasFixos: F.diasInteiros($("#lp-dias").value) || "", horasDia: Math.min(24, Math.max(0, F.num($("#lp-horas").value) || 0)) || "", folgaDias: Math.min(60, Math.max(0, Math.floor(F.num($("#lp-folga").value) || 0))) });
  async function carregarFila() {
    filaHoras = null; erroFila = "";
    const { data, error } = await O.db.rpc("prazo_producao", { itens: [] });
    if (error) erroFila = /prazo_producao/.test(error.message) ? "O banco ainda não tem essa conta. Rode o docs/supabase.sql de novo no SQL Editor do Supabase." : `Não consegui ler a fila: ${erroLegivel(error)}.`;
    else filaHoras = F.num(data?.horas_fila) || 0;
    previaProducao();
  }
  function previaProducao() {
    const { modo, diasFixos, horasDia, folgaDias } = lerProducao();
    $("#lp-fixo").hidden = modo !== "fixo";
    $("#lp-fila").hidden = modo !== "fila";
    const proprio = estado.pecas.filter((p) => p.ativo && p.caracteristicas?.prazoDias);
    const notaProprio = proprio.length ? `<p class="dica">Com prazo próprio: ${proprio.slice(0, 5).map((p) => `${esc(p.nome)} (${F.textoPrazo(0, p.caracteristicas.prazoDias)})`).join(", ")}${proprio.length > 5 ? "…" : ""}</p>` : "";
    if (modo === "fixo") {
      $("#lp-previa").innerHTML = (diasFixos ? `<p class="dica">O cliente vê: <b>Produção: ${F.textoPrazo(0, diasFixos)}.</b></p>` : "") + notaProprio;
      return;
    }
    const semTempo = estado.pecas.filter((p) => p.ativo && !p.caracteristicas?.prazoDias && !(F.num(p.horas) > 0 || F.num(p.minutos) > 0));
    const linhas = [];
    if (erroFila) linhas.push(`<p class="dica erro">${esc(erroFila)}</p>`);
    else if (filaHoras !== null) {
      const h = filaHoras.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
      linhas.push(`<p class="dica">Fila de agora: <b>${h} h</b> de impressão.${horasDia ? ` Uma peça de 3 h pedida hoje ficaria pronta ${F.textoPrazo(0, Math.max(1, Math.ceil((filaHoras + 3) / horasDia) + folgaDias)).replace(/^até/, "em até")}.` : ""}</p>`);
    }
    if (semTempo.length) linhas.push(`<p class="dica alerta">${semTempo.length === 1 ? "1 peça da vitrine está" : `${semTempo.length} peças da vitrine estão`} sem tempo de impressão, e o site não mostra prazo para ${semTempo.length === 1 ? "ela" : "elas"}: ${semTempo.slice(0, 5).map((p) => esc(p.nome)).join(", ")}${semTempo.length > 5 ? "…" : ""}</p>`);
    $("#lp-previa").innerHTML = linhas.join("") + notaProprio;
  }
  for (const id of ["modo", "dias", "horas", "folga"]) $("#lp-" + id).addEventListener("input", previaProducao);

  function preencher() {
    carregarRemetente().catch(() => {});
    const c = F.config(estado.site);
    $("#lf-cep").value = F.formatarCep(c.cepOrigem);
    $("#lf-ufs").value = c.ufsLocal;
    $("#lf-ret").checked = !!c.retirada.ativo;
    $("#lf-ret-texto").value = c.retirada.texto || "";
    $("#lf-local").checked = !!c.local.ativo;
    $("#lf-local-texto").value = c.local.texto || "";
    $("#lf-local-valor").value = c.local.valor ?? "";
    $("#lf-local-prazo").value = c.local.prazo ?? "";
    $("#lf-tabela").innerHTML =
      `<div class="tf-cab"><span>Região</span><span>Valor (R$)</span><span>Prazo (dias úteis)</span></div>` +
      F.REGIOES.map((r) => {
        const t = c.tabela.find((x) => x.id === r.id) || {};
        return `<div class="tf-linha">
          <span class="tf-nome">${esc(r.nome)}<small>${r.ufs.join(", ")}</small></span>
          <input data-tf-valor="${r.id}" type="number" step="0.01" min="0" inputmode="decimal" value="${esc(t.valor ?? "")}" aria-label="Valor do frete para ${esc(r.nome)}" placeholder="a combinar">
          <input data-tf-prazo="${r.id}" type="number" min="0" inputmode="numeric" value="${esc(t.prazo ?? "")}" aria-label="Prazo para ${esc(r.nome)}">
        </div>`;
      }).join("");
    $("#lf-caixas").innerHTML = "";
    c.caixas.forEach(linhaCaixa);
    $("#lf-larg").value = c.pacote.largura;
    $("#lf-alt").value = c.pacote.altura;
    $("#lf-comp").value = c.pacote.comprimento;
    $("#lf-peso").value = c.pacote.peso;
    $("#lf-folga-peso").value = c.folgaPeso;
    $("#lf-folga-cm").value = c.folgaCm;
    $("#lf-real").checked = !!c.real;
    $("#lf-teste").innerHTML = "";
    $("#lp-modo").value = F.modoPrazo(estado.site);
    $("#lp-dias").value = estado.site.producao?.diasFixos ?? "";
    $("#lp-horas").value = estado.site.producao?.horasDia ?? "";
    $("#lp-folga").value = estado.site.producao?.folgaDias ?? 1;
    previaProducao();
    carregarFila().catch(() => {});
    atualizarCaixas();
    montarSimulador();
  }

  function ler() {
    const n = (sel) => { const v = $(sel).value.trim(); return v === "" ? "" : Number(v); };
    return {
      cepOrigem: $("#lf-cep").value.replace(/\D/g, "").slice(0, 8),
      ufsLocal: $("#lf-ufs").value.toUpperCase().replace(/[^A-Z,\s]/g, "").trim(),
      retirada: { ativo: $("#lf-ret").checked, texto: $("#lf-ret-texto").value.trim() },
      local: { ativo: $("#lf-local").checked, texto: $("#lf-local-texto").value.trim(), valor: n("#lf-local-valor"), prazo: n("#lf-local-prazo") },
      tabela: F.REGIOES.map((r) => ({ id: r.id, valor: n(`[data-tf-valor="${r.id}"]`), prazo: n(`[data-tf-prazo="${r.id}"]`) })),
      pacote: { largura: n("#lf-larg") || 16, altura: n("#lf-alt") || 12, comprimento: n("#lf-comp") || 20, peso: n("#lf-peso") || 300 },
      caixas: lerCaixas().filter((c) => c.nome || MEDIDAS.some(([k]) => c[k] !== "")),
      folgaPeso: n("#lf-folga-peso") === "" ? 100 : n("#lf-folga-peso"),
      folgaCm: n("#lf-folga-cm") === "" ? 10 : n("#lf-folga-cm"),
      real: $("#lf-real").checked,
    };
  }

  $("#lf-cep").addEventListener("input", (e) => {
    const d = e.target.value.replace(/\D/g, "").slice(0, 8);
    e.target.value = d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
  });

  $("#lf-salvar").addEventListener("click", async () => {
    const frete = ler();
    if (frete.real && frete.cepOrigem.length !== 8) { avisar("Para o Melhor Envio, preencha o CEP de onde vocês enviam.", true); $("#lf-cep").focus(); return; }
    const incompleta = lerCaixas().findIndex((c) => (c.nome || MEDIDAS.some(([k]) => c[k] !== "")) && !F.medidasCaixa(c));
    if (incompleta >= 0) {
      avisar("Cada caixa precisa das três medidas, de até 99 cm. Corrija ou remova a linha.", true, 6000);
      [...$("#lf-caixas").children[incompleta].querySelectorAll('input[type="number"]')].find((i) => !(Number(i.value) > 0 && Number(i.value) <= 99))?.focus();
      return;
    }
    estado.site = { ...estado.site, frete, producao: lerProducao() };
    const rem = lerRemetente();
    rem.cpf = rem.cpf.replace(/\D/g, ""); rem.uf = rem.uf.toUpperCase();
    try {
      await O.gravarAjuste("site", estado.site);
      if (Object.values(rem).some(Boolean)) { await O.gravarAjuste("remetente", rem); estado.remetente = rem; }
      avisar("Frete e remetente salvos. O simulador do site já usa esses valores.");
    } catch (e) { avisar("Não consegui salvar: " + erroLegivel(e), true, 7000); }
  });

  // Testa a cotação real para um CEP de São Paulo (Av. Paulista)
  $("#lf-testar").addEventListener("click", async () => {
    const frete = ler();
    const alvo = $("#lf-teste");
    if (frete.cepOrigem.length !== 8) { avisar("Preencha o CEP de onde vocês enviam.", true); $("#lf-cep").focus(); return; }
    alvo.innerHTML = `<p class="dica">Consultando o Melhor Envio…</p>`;
    try {
      const cx = F.caixa(frete, null, 1);
      const ops = await F.cotarReal(window.HPR_SUPABASE, frete, "01310100", F.produtos(frete, null, 1));
      alvo.innerHTML = ops.length
        ? `<p class="dica">Funcionou! Pacote de ${cx.comprimento} × ${cx.largura} × ${cx.altura} cm para São Paulo/SP:</p><ul class="lista-teste">${ops.map((o) => `<li>${esc(o.nome)}: <b>${brl(o.valor)}</b>${o.prazo ? `, ${esc(o.prazo)}` : ""}</li>`).join("")}</ul>`
        : `<p class="dica alerta">O Melhor Envio respondeu, mas sem opções para essa caixa.</p>`;
    } catch (e) {
      const m = String(e.message || "");
      const motivo = /não configurado/i.test(m) ? "o segredo MELHOR_ENVIO_TOKEN ainda não foi criado no Supabase."
        : /inválido|vencido/i.test(m) ? "o token do Melhor Envio está errado ou venceu. Gere outro."
        : /frete 404|Failed to fetch|NetworkError|abort/i.test(m) ? "a função de frete não está publicada no Supabase."
        : m;
      alvo.innerHTML = `<p class="dica erro">Não deu: ${esc(motivo)} Enquanto isso, o site usa a tabela.</p>`;
    }
  });

  // ---------- Simulador: usa o que está na tela, mesmo antes de salvar ----------
  const H = window.HPR_ITENS;
  let itens = []; // [{ id, qtd }]
  const pecaDe = (id) => estado.pecas.find((p) => p.id === id);
  const paraFrete = () => itens.map((i) => {
    const p = pecaDe(i.id);
    return { peca: { id: p.id, preco: p.precoVitrine, caracteristicas: p.caracteristicas }, quantidade: i.qtd };
  });
  const cm = (v) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
  const kg = (v) => v.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " kg";
  function medidasDe(p) {
    const c = p.caracteristicas || {};
    const m = [c.largura, c.altura, c.profundidade].filter((x) => F.num(x) > 0).map((x) => cm(F.num(x)));
    return [m.length > 1 ? m.join(" × ") + " cm" : "sem medidas", F.num(c.peso) > 0 ? `${cm(F.num(c.peso))} g` : "sem peso"].join(", ");
  }

  function montarSimulador() {
    itens = itens.filter((i) => pecaDe(i.id));
    const ordem = [...estado.pecas].sort((a, b) => String(a.nome).localeCompare(b.nome));
    $("#fs-peca").innerHTML = `<option value="">Escolha…</option>` + ordem.map((p) => `<option value="${esc(p.id)}">${esc(p.nome)}</option>`).join("");
    simularCaixa();
  }
  function simularCaixa() {
    $("#fs-precos").innerHTML = "";
    $("#fs-cep-linha").hidden = !itens.length;
    $("#fs-itens").innerHTML = itens.map((i) => {
      const p = pecaDe(i.id);
      return `<li>
        ${p.foto ? `<img class="mini" src="${esc(H.miniatura(p.foto))}" alt="" loading="lazy">` : `<span class="mini"></span>`}
        <span class="fs-nome"><b>${esc(p.nome)}</b><small>${esc(medidasDe(p))}</small></span>
        <span class="cpi-ctrl">
          <button type="button" data-fs="${esc(p.id)}|-1" aria-label="Tirar 1: ${esc(p.nome)}">−</button>
          <b>${i.qtd}</b>
          <button type="button" data-fs="${esc(p.id)}|1" aria-label="Pôr mais 1: ${esc(p.nome)}">+</button>
        </span></li>`;
    }).join("");
    const alvo = $("#fs-resultado");
    if (!itens.length) { alvo.innerHTML = `<p class="dica">Escolha uma peça para ver a caixa e o peso cobrado.</p>`; return; }
    const cx = F.caixaVarios(F.config({ frete: ler() }), paraFrete());
    const cubado = (cx.altura * cx.largura * cx.comprimento) / 6000;
    const real = cx.peso / 1000;
    const cobrado = F.pesoTransportadora(cx);
    const nome = cx.nomeCaixa ? `Caixa ${cx.nomeCaixa}` : "Caixa sob medida";
    const porQue = cobrado > real ? `O pacote pesa ${kg(real)}, mas passa de 30 litros e a transportadora cobra pelo volume.`
      : `O pacote pesa ${kg(real)} com a embalagem${cubado > real ? ` e o volume (${kg(cubado)}) não conta até 5 kg` : ""}.`;
    const avisos = [
      cx.nenhumaServe && "Nenhuma caixa cadastrada serve para este pedido.",
      cx.origem !== "peca" && "Tem peça sem medidas: ela entrou como o pacote padrão.",
    ].filter(Boolean);
    alvo.innerHTML = `<p class="fs-caixa"><b>${esc(nome)}</b><span>${cx.comprimento} × ${cx.largura} × ${cx.altura} cm por fora</span></p>
      <p class="fs-peso">${kg(cobrado)}<small>peso cobrado</small></p>
      <p class="dica">${porQue}</p>${avisos.map((a) => `<p class="dica alerta">${a}</p>`).join("")}`;
  }
  $("#fs-peca").addEventListener("change", (e) => {
    const id = e.target.value;
    e.target.value = "";
    if (!id) return;
    const ja = itens.find((i) => i.id === id);
    if (ja) ja.qtd++; else itens.push({ id, qtd: 1 });
    simularCaixa();
  });
  $("#fs-itens").addEventListener("click", (e) => {
    const b = e.target.closest("[data-fs]");
    if (!b) return;
    const corte = b.dataset.fs.lastIndexOf("|");
    const id = b.dataset.fs.slice(0, corte), delta = Number(b.dataset.fs.slice(corte + 1));
    const it = itens.find((i) => i.id === id);
    it.qtd = Math.min(999, it.qtd + delta);
    if (it.qtd < 1) itens = itens.filter((i) => i !== it);
    simularCaixa();
    // A lista foi redesenhada: devolve o foco ao mesmo botão (ou à escolha de peça, se ela saiu)
    ([...document.querySelectorAll("[data-fs]")].find((x) => x.dataset.fs === b.dataset.fs) || $("#fs-peca")).focus();
  });
  // Mudou uma caixa, folga ou pacote padrão: refaz a conta
  $("#tela-frete").addEventListener("input", (e) => {
    if (e.target.closest("#lf-caixas") || ["lf-larg", "lf-alt", "lf-comp", "lf-peso", "lf-folga-peso", "lf-folga-cm"].includes(e.target.id)) simularCaixa();
  });
  $("#fs-cep").addEventListener("input", (e) => (e.target.value = F.formatarCep(e.target.value.replace(/\D/g, "").slice(0, 8))));
  $("#fs-cotar").addEventListener("click", async () => {
    const alvo = $("#fs-precos");
    if ($("#fs-cep").value.replace(/\D/g, "").length !== 8) { avisar("Coloque um CEP com 8 números.", true); $("#fs-cep").focus(); return; }
    alvo.innerHTML = `<p class="dica">Calculando…</p>`;
    try {
      const r = await F.simular({ sb: window.HPR_SUPABASE, site: { frete: ler() }, cep: $("#fs-cep").value, lista: paraFrete() });
      alvo.innerHTML = `<p class="dica">${esc(r.endereco.cidade)}/${esc(r.endereco.uf)}, ${r.fonte === "real" ? "preço do Melhor Envio" : "tabela por região"}:</p>` + (r.opcoes.length
        ? `<ul class="lista-teste">${r.opcoes.map((o) => `<li>${esc(o.nome)}: <b>${o.valor > 0 ? brl(o.valor) : "grátis"}</b>${o.prazo ? `, ${esc(o.prazo)}` : ""}</li>`).join("")}</ul>`
        : `<p class="dica alerta">Sem valor para essa região. Preencha a tabela por região.</p>`);
    } catch { alvo.innerHTML = `<p class="dica erro">Não encontrei esse CEP.</p>`; }
  });

  O.ganchos.frete = preencher;
})();
