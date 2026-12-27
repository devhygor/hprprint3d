# Impressora: ligar a oficina à Bambu Lab A1

Programa que fica aberto no computador da oficina e atende a fila da tela **Impressora**. O passo a passo para instalar está no fim dessa tela.

## Os dois modos

| | Com o Bambu Handy (padrão) | Direto pelo site |
|---|---|---|
| Quem começa a impressão | Vocês, no Bambu Studio | A oficina, depois de alguém confirmar a mesa vazia |
| Modo da A1 | Normal | Somente LAN + desenvolvedor (firmware 01.05 ou mais novo) |
| Bambu Handy e nuvem | Funcionam | Param na A1 enquanto o modo estiver ligado |
| Andamento | No Bambu Handy | Na oficina |

A A1 só aceita ordem de outro programa em modo desenvolvedor. Por isso os dois não funcionam ao mesmo tempo.

## Arquivos

- `iniciar.bat`: abre o programa no Windows. No Mac ou Linux: `python3 -m pip install paho-mqtt` e `python3 agente.py`
- `agente.py`: atende a fila. `--simular` testa tudo sem a impressora (usa a fila de verdade, mas o que for liberado termina como cancelado); `--configurar` pergunta os dados de novo
- `fatiador.py`: fatia com o Bambu Studio ou o OrcaSlicer instalado
- `bambu.py`: fala com a A1 pela rede local

As senhas ficam só no computador, em `.hpr-impressora/config.json` na pasta do usuário. No mesmo arquivo dá para trocar `fatiador` (caminho do programa), `processo` e `filamento` (nomes dos perfis; padrão `0.20mm Standard @BBL A1` e `Bambu PLA Basic @BBL A1`).

## Travas

- Nada começa sem alguém liberar na oficina, e a liberação vale 10 minutos
- Cada impressão precisa da própria liberação: quando uma começa, as outras liberadas voltam para a fila
- Só manda se a A1 estiver livre, com o bico do arquivo e com o mesmo material no lugar escolhido (conferidos de novo depois da cópia). Se a A1 não souber qual filamento está no lugar, escolha o material na tela dela
- O programa guarda o certificado da A1 na primeira conexão e não fala com outro aparelho no lugar dela. Se ela for trocada ou atualizada e parar de conectar, rode com `--configurar`
- Se o programa fechar no meio, ele nunca manda imprimir de novo sozinho
- O usuário do programa no Supabase vê só a fila de impressão, não vê pedidos nem clientes, e só muda o andamento
- Projeto do Bambu Studio salvo para a A1 é fatiado com as configurações dele; os outros arquivos usam o perfil padrão

## Se a cópia do arquivo falhar

A cópia para o cartão da A1 vai criptografada. Há relatos de A1 que trava nesse canal. Se a mensagem de falha na cópia se repetir com o cartão no lugar, acrescente `"dados_sem_tls": true` no `config.json` e abra o programa de novo. Só o arquivo passa a ir sem criptografia; o código de acesso continua protegido. Nesse caso, alguém dentro da rede de vocês poderia ver ou trocar o arquivo no caminho.
