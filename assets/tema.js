// Tema da oficina: igual ao aparelho (padrão), claro ou escuro. A escolha fica guardada neste navegador.
// Carregado no <head>, antes de desenhar a página, para a tela não piscar na cor errada.
(() => {
  const CHAVE = "hpr-tema";
  const raiz = document.documentElement;
  const aparelho = matchMedia("(prefers-color-scheme: dark)");
  let escolha = "auto";
  const ler = () => {
    try { const v = localStorage.getItem(CHAVE); escolha = v === "claro" || v === "escuro" ? v : "auto"; } catch {}
  };
  function aplicar() {
    raiz.dataset.tema = escolha === "auto" ? (aparelho.matches ? "escuro" : "claro") : escolha;
    document.querySelectorAll("[data-tema-escolha]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.temaEscolha === escolha)));
  }

  ler();
  aplicar();
  document.addEventListener("DOMContentLoaded", aplicar);
  aparelho.addEventListener("change", aplicar);
  addEventListener("storage", (e) => { if (e.key === CHAVE || e.key === null) { ler(); aplicar(); } }); // outra aba da oficina
  addEventListener("beforeprint", () => { raiz.dataset.tema = "claro"; }); // no papel, texto escuro
  addEventListener("afterprint", aplicar);
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-tema-escolha]");
    if (!b) return;
    escolha = b.dataset.temaEscolha;
    try { localStorage.setItem(CHAVE, escolha); } catch {}
    aplicar();
  });
})();
