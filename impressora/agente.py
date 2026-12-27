"""Liga a fila de impressão da oficina à Bambu Lab A1. Fica rodando no computador da oficina.

Com o Bambu Handy (padrão): fatia e abre o arquivo no Bambu Studio, e a pessoa clica em imprimir.
Direto pelo site: manda para a impressora pela rede local, com ela em modo desenvolvedor.

  python agente.py              funciona de verdade (na primeira vez, pergunta os dados da impressora)
  python agente.py --simular    faz tudo, menos falar com a impressora
  python agente.py --configurar pergunta os dados de novo

Direto pelo site, só imprime o que alguém liberou na oficina, confirmando que a mesa está vazia. Ver LEIA-ME.md.
"""
import argparse
import datetime
import getpass
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from email.utils import parsedate_to_datetime
from pathlib import Path

import fatiador
from bambu import ErroImpressora, Impressora, ImpressoraSimulada, SemImpressora, buscar_certificados, mapear

PASTA = Path.home() / ".hpr-impressora"
CONFIG = PASTA / "config.json"
PRONTOS = PASTA / "prontos"
SUPABASE = "https://jigtikrzkmbcknbnxulk.supabase.co"
CHAVE = "sb_publishable_YVPcPRHo1L6UZ5vcUtZyrQ_zVZTJSGB"  # chave pública, a mesma do site
USUARIO_PADRAO = "impressora@hprprint3d.hygor.com.br"
CICLO = 5  # segundos entre uma olhada na fila e outra
BATIMENTO = 15  # de quanto em quanto tempo avisa a oficina que está vivo
VALIDADE_LIBERACAO = 10 * 60  # depois disso a mesa pode não estar mais vazia
ESPERA_INICIO = 3 * 60
MAX_ARQUIVO = 50 * 1024 * 1024  # limite do armazenamento


def log(texto):
    print(f"{datetime.datetime.now():%d/%m %H:%M:%S}  {texto}", flush=True)


class ErroBanco(Exception):
    pass


class Banco:
    """O mínimo do Supabase: entrar, ler e mudar linhas, baixar e guardar arquivo."""

    def __init__(self, url, chave, email, senha):
        self.url, self.chave, self.email, self.senha = url.rstrip("/"), chave, email, senha
        self.token, self.vence, self.agora = "", 0.0, None

    def _pedir(self, metodo, caminho, corpo=None, cabecalhos=None, token=None):
        dados = json.dumps(corpo).encode() if isinstance(corpo, (dict, list)) else corpo
        pedido = urllib.request.Request(self.url + caminho, data=dados, method=metodo, headers={
            "apikey": self.chave, "Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {}), **(cabecalhos or {})})
        try:
            with urllib.request.urlopen(pedido, timeout=60) as r:
                if r.headers.get("Date"):
                    self.agora = parsedate_to_datetime(r.headers["Date"])
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 401:
                self.token = ""
            raise ErroBanco(f"o banco respondeu {e.code}: {e.read()[:200].decode('utf-8', 'replace')}") from None
        except OSError as e:
            raise ErroBanco(f"sem conexão com o banco ({e})") from None

    def _autorizado(self, *args, **kw):
        if not self.token or time.monotonic() > self.vence:
            r = json.loads(self._pedir("POST", "/auth/v1/token?grant_type=password", {"email": self.email, "password": self.senha}))
            self.token, self.vence = r["access_token"], time.monotonic() + r["expires_in"] - 120
        return self._pedir(*args, token=self.token, **kw)

    def ler(self, tabela, **filtros):
        return json.loads(self._autorizado("GET", f"/rest/v1/{tabela}?{urllib.parse.urlencode(filtros)}"))

    def mudar(self, id_, de, **campos):
        """Muda a impressão só se ela ainda estiver no status esperado. Devolve a linha, ou None se alguém mudou antes."""
        filtro = urllib.parse.urlencode({"id": f"eq.{id_}", "status": f"in.({','.join(de)})"})
        linhas = json.loads(self._autorizado("PATCH", f"/rest/v1/impressoes?{filtro}", corpo=campos, cabecalhos={"Prefer": "return=representation"}))
        return linhas[0] if linhas else None

    def bater(self, situacao):
        self._autorizado("POST", "/rest/v1/impressoras", corpo={"id": "a1", "situacao": situacao}, cabecalhos={"Prefer": "resolution=merge-duplicates"})

    def baixar(self, caminho, destino):
        Path(destino).write_bytes(self._autorizado("GET", "/storage/v1/object/authenticated/impressao/" + urllib.parse.quote(caminho)))

    def guardar(self, caminho, origem):
        self._autorizado("POST", "/storage/v1/object/impressao/" + urllib.parse.quote(caminho), corpo=Path(origem).read_bytes(), cabecalhos={"Content-Type": "application/octet-stream"})


def nome_trabalho(imp):
    """Nome que aparece na tela da impressora. Termina com o id, que é como o programa reconhece o trabalho."""
    texto = unicodedata.normalize("NFKD", re.sub(r"(\.gcode)?\.(3mf|stl)$", "", imp["nome"], flags=re.I)).encode("ascii", "ignore").decode()
    curto = re.sub(r"[^A-Za-z0-9]+", "-", texto).strip("-")[:28].strip("-") or "peca"
    return f"{curto}-{imp['id'].replace('-', '')[:10]}"


def abrir_no_fatiador(escolhido, arquivo):
    achado = fatiador.achar_fatiador(escolhido)
    if achado:
        subprocess.Popen([achado[0], str(arquivo)], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    elif platform.system() == "Windows":
        os.startfile(arquivo)
    else:
        abridor = "open" if platform.system() == "Darwin" else shutil.which("xdg-open")
        if not abridor:
            raise OSError("não achei com o que abrir o arquivo")
        subprocess.Popen([abridor, str(arquivo)])


class Agente:
    def __init__(self, banco, impressora, config):
        self.banco, self.impressora, self.config = banco, impressora, config
        self.atual = None  # impressão que está sendo enviada ou impressa
        self.enviada_em = 0.0
        self.fatiada = None  # (id, resultado) do último fatiamento, até o banco confirmar que guardou
        self.batida, self.ultima = 0.0, None

    # ---------- Ciclo ----------
    def retomar(self):
        """Ao abrir: descobre o que aconteceu com o que ficou pela metade. Nunca manda imprimir de novo sozinho."""
        for imp in self.banco.ler("impressoes", select="*", status="in.(fatiando,enviando,imprimindo,cancelando)", order="criado_em"):
            if imp["status"] == "fatiando":
                self.banco.mudar(imp["id"], ["fatiando"], status="nova")
            elif self._e_o_trabalho(imp, self.impressora.situacao()):
                self.atual, self.enviada_em = imp, time.monotonic()
                log(f"Continuando a acompanhar {imp['nome']}.")
            else:
                self._encerrar(imp, "falhou", "O programa da impressora parou no meio e não sei como terminou. Confira a impressora.")

    def ciclo(self):
        situacao = self.impressora.situacao()
        if self.atual:
            self._devolver_liberadas()
            self._acompanhar(situacao)
        else:
            self._proxima(situacao)
        self._bater(self.impressora.situacao())

    def preparar(self, situacao):
        """Impressora ainda fora do ar: continua fatiando e abrindo arquivos, sem mexer no que já foi enviado."""
        self._proxima(situacao, so_preparar=True)
        self._bater(situacao)

    def _bater(self, situacao):
        resumo = {k: situacao.get(k) for k in ("conectada", "estado", "progresso", "trabalho", "lugares")}
        if resumo != self.ultima or time.monotonic() - self.batida > BATIMENTO:
            self.banco.bater({**situacao, "fatiador": bool(fatiador.achar_fatiador(self.config.get("fatiador", "")))})
            self.ultima, self.batida = resumo, time.monotonic()

    def _devolver_liberadas(self):
        """Uma liberação vale para uma mesa vazia: depois que outra impressão começa, a pessoa precisa olhar de novo."""
        for imp in self.banco.ler("impressoes", select="id", status="eq.liberada"):
            self.banco.mudar(imp["id"], ["liberada"], status="pronta", mensagem="Outra impressão começou antes desta. Quando a mesa estiver vazia, libere de novo.")

    def _proxima(self, situacao, so_preparar=False):
        self._guardar_fatiada()
        fila = self.banco.ler("impressoes", select="*", status="in.(nova,abrir,liberada,cancelando)", order="criado_em")
        for imp in fila:
            if imp["status"] == "cancelando" and not so_preparar:
                self._encerrar(imp, "cancelada", "Cancelada antes de começar.")
            elif imp["status"] == "abrir":
                self._abrir(imp)
        liberadas = [i for i in fila if i["status"] == "liberada"]
        if liberadas:
            self._imprimir(liberadas[0], situacao)
            return
        novas = [i for i in fila if i["status"] == "nova"]
        if novas and fatiador.achar_fatiador(self.config.get("fatiador", "")):
            self._fatiar(novas[0])

    @staticmethod
    def _e_o_trabalho(imp, situacao):
        return situacao["conectada"] and situacao["trabalho"] == nome_trabalho(imp)

    def _encerrar(self, imp, status, mensagem):
        self.banco.mudar(imp["id"], ["enviando", "imprimindo", "cancelando"], status=status, mensagem=mensagem)
        log(f"{imp['nome']}: {status}. {mensagem or ''}")

    # ---------- Fatiar ----------
    def _fatiar(self, imp):
        if not self.banco.mudar(imp["id"], ["nova"], status="fatiando", mensagem=None):
            return
        log(f"Fatiando {imp['nome']}…")
        with tempfile.TemporaryDirectory(prefix="hpr-") as pasta:
            origem, pronto = os.path.join(pasta, "origem"), os.path.join(pasta, "pronto.gcode.3mf")
            try:
                self.banco.baixar(imp["arquivo"], origem)
                info = fatiador.fatiar(origem, pronto, self.config.get("fatiador", ""), self.config.get("processo") or fatiador.PROCESSO, self.config.get("filamento") or fatiador.FILAMENTO)
                destino = f"fatiado/{imp['id']}-{int(time.time())}.gcode.3mf"
                if os.path.getsize(pronto) > MAX_ARQUIVO:
                    raise fatiador.ErroFatiar("Depois de fatiado, o arquivo passou de 50 MB, o limite do armazenamento. Divida em mais mesas ou imprima pelo Bambu Studio.")
                self.banco.guardar(destino, pronto)
                resultado = {"status": "pronta", "fatiado": destino, "info": info, "mesa": info["mesas"][0]["indice"], "mensagem": None}
                log(f"{imp['nome']}: fatiado, esperando alguém liberar na oficina.")
            except fatiador.ErroFatiar as e:
                resultado = {"status": "falhou", "mensagem": str(e)}
                log(f"{imp['nome']}: {e}")
            except ErroBanco as e:
                resultado = {"status": "nova"}
                log(f"{imp['nome']}: {e}. Vou fatiar de novo.")
        self.fatiada = (imp["id"], resultado)
        self._guardar_fatiada()

    def _guardar_fatiada(self):
        """Se o banco cair bem nessa hora, tenta de novo no próximo ciclo em vez de deixar a impressão presa em "fatiando"."""
        if self.fatiada:
            id_, resultado = self.fatiada
            self.banco.mudar(id_, ["fatiando"], **resultado)
            self.fatiada = None

    # ---------- Com o Bambu Handy: abrir no Bambu Studio ----------
    def _abrir(self, imp):
        PRONTOS.mkdir(parents=True, exist_ok=True)
        for antigo in PRONTOS.glob("*.3mf"):
            if time.time() - antigo.stat().st_mtime > 7 * 86400:
                antigo.unlink(missing_ok=True)
        destino = PRONTOS / f"{nome_trabalho(imp)}.gcode.3mf"
        self.banco.baixar(imp["fatiado"], destino)
        try:
            abrir_no_fatiador(self.config.get("fatiador", ""), destino)
            mensagem = "Aberto no Bambu Studio do computador da oficina. Lá, clique em imprimir."
        except OSError as e:
            mensagem = f"Não consegui abrir o Bambu Studio ({e.strerror or e}). O arquivo está em {destino}."
        self.banco.mudar(imp["id"], ["abrir"], status="pronta", mensagem=mensagem)
        log(f"{imp['nome']}: {mensagem}")

    # ---------- Imprimir ----------
    def _venceu(self, imp):
        liberada = datetime.datetime.fromisoformat(re.sub(r"\.\d+", "", imp["liberada_em"]))  # Python antigo não lê toda fração de segundo
        return (self.banco.agora - liberada).total_seconds() > VALIDADE_LIBERACAO

    @staticmethod
    def _conferir(imp, info, mesa, situacao):
        """Bico e filamentos da impressora contra os do arquivo. Devolve o mapa de filamentos para o comando."""
        if not situacao["bico"] or not info["bico"]:
            raise ErroImpressora(f"Não sei o tamanho do bico {'da impressora' if info['bico'] else 'do arquivo'}, então não dá para conferir se combinam.")
        if float(situacao["bico"]) != float(info["bico"]):
            raise ErroImpressora(f"O arquivo é para bico de {info['bico']} mm e a impressora está com {situacao['bico']} mm.")
        return mapear(mesa["filamentos"], imp["mapa"], situacao["lugares"])

    def _imprimir(self, imp, situacao):
        if self._venceu(imp):
            self.banco.mudar(imp["id"], ["liberada"], status="pronta", mensagem="A liberação venceu antes de a impressora ficar disponível. Confira a mesa e libere de novo.")
            return
        if situacao.get("sem_envio"):
            self.banco.mudar(imp["id"], ["liberada"], status="pronta", mensagem="O programa do computador ainda não tem os dados da impressora. Abra com --configurar e preencha.")
            return
        if situacao["estado"] in ("preparando", "imprimindo", "pausada"):
            self._devolver_liberadas()  # começaram outra pela tela da impressora
            return
        if situacao["estado"] != "livre":
            return  # tenta de novo no próximo ciclo, até a liberação vencer
        if not self.banco.mudar(imp["id"], ["liberada"], status="enviando", progresso=0, mensagem=None):
            return
        log(f"Enviando {imp['nome']} para a impressora…")
        trabalho = nome_trabalho(imp)
        mandou = False
        try:
            with tempfile.TemporaryDirectory(prefix="hpr-") as pasta:
                arquivo = os.path.join(pasta, "imprimir.3mf")
                self.banco.baixar(imp["fatiado"], arquivo)
                info = fatiador.ler_fatiado(arquivo)
                fatiador.conferir_a1(info)
                mesa = next((m for m in info["mesas"] if m["indice"] == imp["mesa"]), None)
                if not mesa:
                    raise ErroImpressora(f"O arquivo não tem a mesa {imp['mesa']} fatiada.")
                self._conferir(imp, info, mesa, situacao)
                self.impressora.enviar(arquivo, trabalho + ".3mf")
            # O envio pode demorar: se alguém cancelou nesse meio-tempo, não começa
            if not self.banco.mudar(imp["id"], ["enviando"], status="enviando"):
                self._encerrar(imp, "cancelada", "Cancelada antes de começar.")
                return
            # Nesse tempo também podem ter trocado o filamento, ou a liberação pode ter vencido
            if self._venceu(imp):
                raise ErroImpressora("A liberação venceu enquanto o arquivo ia para a impressora. Confira a mesa e tente de novo.")
            mapa = self._conferir(imp, info, mesa, self.impressora.situacao())
            mandou = True
            self.impressora.imprimir(trabalho + ".3mf", trabalho, imp["mesa"], *mapa)
        except (ErroImpressora, fatiador.ErroFatiar) as e:
            self._encerrar(imp, "falhou", str(e))
            return
        except ErroBanco:
            if not mandou:
                self._tentar_encerrar(imp, "O envio foi interrompido antes de começar. Pode liberar de novo.")
            raise
        self.atual, self.enviada_em = imp, time.monotonic()

    def _tentar_encerrar(self, imp, mensagem):
        try:
            self._encerrar(imp, "falhou", mensagem)
        except ErroBanco:
            self.atual, self.enviada_em = imp, 0.0  # sem banco agora: resolve no próximo ciclo

    def _acompanhar(self, situacao):
        imp = self.atual
        linhas = self.banco.ler("impressoes", select="*", id=f"eq.{imp['id']}")
        if not linhas or linhas[0]["status"] not in ("enviando", "imprimindo", "cancelando"):
            self.atual = None
            return
        imp = self.atual = linhas[0]
        nosso = self._e_o_trabalho(imp, situacao)
        if imp["status"] == "cancelando":
            if nosso and situacao["estado"] in ("preparando", "imprimindo", "pausada"):
                self.impressora.parar()
                return  # confirma no próximo ciclo que parou mesmo
            if not situacao["conectada"]:
                return
            if nosso or time.monotonic() - self.enviada_em > ESPERA_INICIO:
                self._encerrar(imp, "cancelada", "Parada pela oficina.")
                self.atual = None
            return
        if not situacao["conectada"]:
            return  # a impressão segue sozinha; volta a acompanhar quando a rede voltar
        if not nosso:
            recusa = self.impressora.motivo_recusa()
            if imp["status"] == "imprimindo":
                self._encerrar(imp, "falhou", "A impressora começou outro trabalho e perdi o fim deste. Confira a peça.")
            elif recusa:
                self._encerrar(imp, "falhou", recusa)
            elif time.monotonic() - self.enviada_em > ESPERA_INICIO:
                self._encerrar(imp, "falhou", "A impressora não confirmou o começo. Confira a tela dela antes de tentar de novo.")
            else:
                return
            self.atual = None
        elif situacao["estado"] == "livre" and imp["status"] == "enviando" and time.monotonic() - self.enviada_em <= ESPERA_INICIO:
            return  # o nome já trocou, mas o estado ainda pode ser o da impressão anterior
        elif situacao["gcode_state"] == "FINISH" and situacao.get("simulada"):
            self._encerrar(imp, "cancelada", "Simulação: nada foi impresso.")
            self.atual = None
        elif situacao["gcode_state"] == "FINISH":
            self.banco.mudar(imp["id"], ["enviando", "imprimindo"], status="concluida", progresso=100, restante_min=0, mensagem=None)
            log(f"{imp['nome']}: terminou.")
            self.atual = None
        elif situacao["estado"] == "livre":
            codigo = f" (código {situacao['erro']:08X})" if situacao["erro"] else ""
            self._encerrar(imp, "falhou", f"A impressora parou antes do fim{codigo}. Veja a tela dela.")
            self.atual = None
        elif situacao["estado"] in ("preparando", "imprimindo", "pausada"):
            mensagem = "Pausada. Veja a tela da impressora." if situacao["estado"] == "pausada" else None
            novo = {"status": "imprimindo", "progresso": min(100, max(0, situacao["progresso"])), "restante_min": situacao["restante_min"], "mensagem": mensagem}
            if any(imp.get(k) != v for k, v in novo.items()):
                self.banco.mudar(imp["id"], ["enviando", "imprimindo"], **novo)


# ---------- Configuração ----------
def perguntar(antiga, simular):
    def campo(texto, chave, padrao="", segredo=False, opcional=False):
        atual = antiga.get(chave) or padrao
        dica = " [Enter mantém o atual]" if segredo and atual else f" [{atual}]" if atual else ""
        while True:
            valor = (getpass.getpass if segredo else input)(f"{texto}{dica}: ").strip() or atual
            if valor or opcional:
                return valor

    print("\nUsuário criado no Supabase só para este programa (passo 2 do LEIA-ME).")
    nova = {**antiga, "email": campo("E-mail", "email", USUARIO_PADRAO), "senha": campo("Senha (não aparece enquanto digita)", "senha", segredo=True)}
    if not simular:
        print("\nDados da A1, na tela dela em Configurações > WLAN (IP e código) e Configurações > Dispositivo (número de série).")
        print("Só servem para imprimir direto pelo site. Se vão continuar com o Bambu Handy, deixe o IP vazio e aperte Enter (ou digite - para apagar o que está guardado).")
        nova["ip"] = campo("IP da impressora", "ip", opcional=True)
        if nova["ip"] == "-":  # apaga o que estava guardado
            nova["ip"] = ""
        nova.pop("certificados", None)  # impressora nova ou atualizada: guarda o certificado de novo
        if nova["ip"]:
            nova.update(serial=campo("Número de série", "serial").upper(), codigo=campo("Código de acesso", "codigo", segredo=True))
    guardar_config(nova)
    print(f"\nGuardado em {CONFIG}. Esse arquivo tem senha: não mande para ninguém.\n")
    return nova


def guardar_config(config):
    PASTA.mkdir(mode=0o700, exist_ok=True)
    with open(os.open(CONFIG, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        json.dump(config, f, indent=2, ensure_ascii=False)


def ler_config(configurar):
    if not CONFIG.exists():
        return {}
    try:
        return json.loads(CONFIG.read_text(encoding="utf-8"))
    except ValueError:
        if configurar:
            return {}
        sys.exit(f"O arquivo {CONFIG} está com erro. Corrija, ou rode com --configurar para preencher de novo.")


def main():
    opcoes = argparse.ArgumentParser(description="Liga a oficina da HPR Print 3D à Bambu Lab A1.")
    opcoes.add_argument("--simular", action="store_true", help="não fala com a impressora; o que for liberado termina como cancelado")
    opcoes.add_argument("--configurar", action="store_true", help="pergunta os dados de novo")
    args = opcoes.parse_args()
    if sys.version_info < (3, 9):
        sys.exit("Precisa do Python 3.9 ou mais novo.")

    config = ler_config(args.configurar)
    if args.configurar or not (config.get("email") and config.get("senha")):
        config = perguntar(config, args.simular)

    try:
        if args.simular:
            impressora = ImpressoraSimulada()
        elif config.get("ip"):
            if not config.get("certificados"):
                config["certificados"] = buscar_certificados(config["ip"])
                guardar_config(config)
            impressora = Impressora(config["ip"], config["serial"], config["codigo"], config["certificados"], bool(config.get("dados_sem_tls")))
        else:
            impressora = SemImpressora()
    except ErroImpressora as e:
        sys.exit(f"{e} Na primeira vez ela precisa estar ligada e na mesma rede. Confira e abra de novo.")
    except ImportError:
        sys.exit("Falta uma peça: rode  python -m pip install paho-mqtt  e abra de novo.")
    agente = Agente(Banco(config.get("supabase") or SUPABASE, config.get("chave") or CHAVE, config["email"], config["senha"]), impressora, config)
    achado = fatiador.achar_fatiador(config.get("fatiador", ""))
    sem_envio = isinstance(impressora, SemImpressora)
    log("MODO SIMULADO: nada vai para a impressora." if args.simular else "Ligado. Deixe esta janela aberta.")
    if sem_envio:
        log("Modo com o Bambu Handy: abro os arquivos no Bambu Studio e vocês clicam em imprimir.")
    log(f"Fatiador: {achado[0]}" if achado else "Bambu Studio não encontrado: só arquivos já fatiados vão imprimir.")

    retomou, conectada, erro = False, None, ""
    try:
        while True:
            situacao = impressora.situacao()
            if not sem_envio and situacao["conectada"] != conectada:
                conectada = situacao["conectada"]
                log("Impressora conectada." if conectada else "Procurando a impressora na rede…")
            try:
                # Só mexe no que ficou pela metade depois de ouvir a impressora
                if not retomou and (conectada or sem_envio):
                    agente.retomar()
                    retomou = True
                if retomou:
                    agente.ciclo()
                else:
                    agente.preparar(situacao)
                if erro:
                    log("Voltou ao normal.")
                erro = ""
            except (ErroBanco, ErroImpressora) as e:
                if str(e) != erro:
                    log(f"Atenção: {e}. Vou tentando de novo.")
                erro = str(e)
            time.sleep(CICLO)
    except KeyboardInterrupt:
        log("Desligado. Uma impressão em andamento continua na impressora.")
    finally:
        impressora.fechar()


if __name__ == "__main__":
    main()
