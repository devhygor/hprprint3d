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
- `agente.py`: atende a fila. `--simular` testa tudo sem a impressora; `--configurar` pergunta os dados de novo
- `fatiador.py`: fatia com o Bambu Studio ou o OrcaSlicer instalado
- `bambu.py`: fala com a A1 pela rede local

As senhas ficam só no computador, em `.hpr-impressora/config.json` na pasta do usuário. No mesmo arquivo dá para trocar `fatiador` (caminho do programa), `processo` e `filamento` (nomes dos perfis; padrão `0.20mm Standard @BBL A1` e `Bambu PLA Basic @BBL A1`).

## Travas

- Nada começa sem alguém liberar na oficina, e a liberação vale 10 minutos
- Só manda se a A1 estiver livre, com o bico do arquivo e com o mesmo material no lugar escolhido
- Se o programa fechar no meio, ele nunca manda imprimir de novo sozinho
- O usuário do programa no Supabase vê só a fila de impressão, não vê pedidos nem clientes
- Projeto do Bambu Studio salvo para a A1 é fatiado com as configurações dele; os outros arquivos usam o perfil padrão
