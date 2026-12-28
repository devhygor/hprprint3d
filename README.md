# HPR Print 3D

Site da loja [@hprprint3d](https://www.instagram.com/hprprint3d/), em https://hprprint3d.hygor.com.br (servido pela VPS, que puxa a `main` a cada 5 min). O endereço antigo `devhygor.github.io/hprprint3d` continua no GitHub Pages só para redirecionar.

- `index.html` — vitrine pública (lê peças e dados da loja do Supabase)
- `admin.html` — oficina: pedidos, peças, precificador, financeiro (entradas e saídas por mês), custos e dados da loja. Login por e-mail e senha do Supabase
- Todos os dados ficam no Supabase. `docs/supabase.sql` cria tabelas, regras de segurança (RLS) e o armazenamento de fotos
- Carrinho: o cliente junta várias peças num pedido só (guardado no navegador até enviar). O pedido continua sendo uma linha em `pedidos`; os itens ficam na coluna `itens` (`{ id, nome, qtd, cor, foto, preco, feito }`), onde `feito` é quantas unidades já foram produzidas. As colunas `peca`/`quantidade`/`cor` guardam o resumo, para o financeiro e os e-mails seguirem funcionando
- Fotos das peças: a oficina salva tudo em `fotos/pecas/leve/` (JPEG até 1600 px + miniatura `-p.jpg` de 640 px que os cards usam). `scripts/fotos_leves.py` converte fotos antigas/importadas (`envrun HPRPRINT3D -- python scripts/fotos_leves.py --aplicar`)
- Impressora: a tela **Impressora** da oficina tem a fila (tabela `impressoes`) e `impressora/agente.py`, aberto no computador da oficina, fatia e abre no Bambu Studio ou manda para a A1. Ver `impressora/LEIA-ME.md`
- `data/*.json` são só reserva caso o Supabase não responda
- `.github/workflows/manter-supabase.yml` evita que o projeto gratuito pause

## Como o preço é calculado (por peça)

- Filamento = gramas ÷ peso do rolo × preço do rolo
- Energia = horas × consumo (kW) × tarifa (R$/kWh)
- Desgaste = horas × R$/hora
- Reserva p/ falhas = % sobre filamento + energia + desgaste
- Mão de obra = preparo da impressão (dividido pelas peças) + minutos de acabamento × valor da hora
- \+ embalagem, acabamento, licença e outros
- Preço sugerido = (custo + tarifa fixa + frete) ÷ (1 − margem − impostos − comissão), respeitando as faixas de cada canal
- Mercado Livre: o "frete" é o custo de envio por preço e peso cobrado (`ENVIO_ML` em `assets/precificador.js`). O peso cobrado é o maior entre o real e o cubado (C × L × A ÷ 6000) da caixa que o site usaria para uma unidade
- Quando uma taxa mudar: atualize `CONFIG_PADRAO` e, para trocar também em quem já salvou os custos, inclua os valores antigos em `FAIXAS_ANTIGAS`

## Mercado Livre

- A função `supabase/functions/mercadolivre` recebe os avisos de venda, renova o acesso, publica peças e consulta comissão e envio. Precisa de `ML_CLIENT_ID` e `ML_CLIENT_SECRET` nos segredos do Supabase e de "Verify JWT" desligado (ela confere a equipe por conta própria). O passo a passo está em Oficina, Canais de venda
- A venda vira o pedido `ML-<número>`, já aprovado e pago. Compra de carrinho com várias peças vira um pedido só. A função só anda com o status para a frente e não mexe no que a equipe marcou como produzido
- Os dados de lá ficam em `pedidos.externo` (taxas, custo de envio, link da venda). Ao ser postada, a venda entra no Financeiro com as taxas como gasto
- `ml_anuncios` liga cada anúncio à peça e à cor. `ml_conta` guarda o acesso, e nem a equipe lê essa tabela pelo site

## Como o prazo de produção é definido

Na oficina, em Frete e caixas, a equipe escolhe (ajuste `site`, chave `producao`):

- **Prazo fixo** (`modo: "fixo"`): `diasFixos` dias úteis para a loja toda
- **Pela fila** (`modo: "fila"`): (horas que faltam imprimir dos pedidos aprovados + horas do carrinho) ÷ horas de impressão por dia, arredondado para cima, + dias de folga. A conta fica no banco (`prazo_producao`, seção 12 de `docs/supabase.sql`), e o visitante recebe só os dias. Item da fila sem tempo cadastrado conta como a média do catálogo; peça do carrinho sem tempo não mostra prazo

Uma peça pode ter prazo próprio (`caracteristicas.prazoDias`), que vale no lugar do prazo da loja. No carrinho vale o maior. Medida personalizada e ideia livre não mostram prazo.

## Como a caixa do frete é escolhida

- Com caixas cadastradas (oficina, Frete e caixas): a menor em que todas as peças cabem, com até 1 cm de proteção de cada lado de cada peça. Para o frete vai a medida de fora (+1 cm)
- Sem caixas, ou se nenhuma servir: sob medida, com as peças empilhadas e a folga uma vez só para o pedido inteiro
- Peça sem medidas usa o pacote padrão

## Arquivo de impressão do chaveiro com nome

- `assets/chaveiro3d.js` monta o 3MF (base e nome em filamentos separados) ou o STL no navegador, a partir de `personalizacao` no item do pedido. Nada fica guardado: o arquivo é refeito a cada clique
- Fontes e medidas vêm de `assets/chaveiro.js`, as mesmas da prévia da loja. As alturas (base 2,4 mm, nome 1,2 mm) ficam no `chaveiro3d.js`
- O 3MF sai sem fatiar, com as cópias que faltam produzir arrumadas na mesa de 256 × 256 mm
- `HPR_CHAVEIRO3D.gerar(item, { formato, qtd, pedido })` devolve `{ blob, nome, qtd, cabem, tamanho }`
