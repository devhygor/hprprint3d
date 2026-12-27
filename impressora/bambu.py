"""Conversa com a Bambu Lab A1 pela rede local (modo desenvolvedor): MQTT para comandar e FTPS para mandar o arquivo.

A Bambu não documenta esse protocolo. O que está aqui segue o que projetos abertos usam com a A1.
"""
import ftplib
import json
import os
import socket
import ssl
import threading
import time

USUARIO = "bblp"
OCUPADA = {"PREPARE", "SLICING", "RUNNING", "PAUSE"}
CARRETEL_EXTERNO = 254
SITUACOES = {"IDLE": "livre", "FINISH": "livre", "FAILED": "livre", "PREPARE": "preparando", "SLICING": "preparando", "RUNNING": "imprimindo", "PAUSE": "pausada"}


class ErroImpressora(Exception):
    """Problema com a impressora, com um texto que faz sentido na oficina."""


def buscar_certificados(ip, porta_mqtt=8883, porta_ftp=990):
    """Certificados que a impressora mostra agora, para guardar e exigir os mesmos dali em diante."""
    try:
        return "".join(dict.fromkeys(ssl.get_server_certificate((ip, porta), timeout=10) for porta in (porta_mqtt, porta_ftp)))
    except OSError as e:
        raise ErroImpressora(f"Não encontrei a impressora em {ip} ({e}).") from None


def _tls(certificados):
    # O certificado da impressora é assinado pela própria Bambu, então não dá para conferir como o de um site.
    # Em vez disso, só aceita o que foi guardado na primeira conexão: outro aparelho na rede não se passa por ela.
    contexto = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    contexto.check_hostname = False
    contexto.verify_flags |= 0x80000  # VERIFY_X509_PARTIAL_CHAIN: confia no certificado guardado, sem precisar da autoridade
    contexto.load_verify_locations(cadata=certificados)
    return contexto


class _FTPS(ftplib.FTP_TLS):
    """FTPS implícito (porta 990)."""

    def __init__(self, contexto, dados_com_tls):
        super().__init__(context=contexto)
        self.dados_com_tls = dados_com_tls

    def connect(self, host="", port=990, timeout=60, source_address=None):
        self.host, self.port, self.timeout = host, port, timeout
        self.sock = self.context.wrap_socket(socket.create_connection((host, port), timeout), server_hostname=host)
        self.af = self.sock.family
        self.file = self.sock.makefile("r", encoding=self.encoding)
        self.welcome = self.getresp()
        return self.welcome

    def ntransfercmd(self, cmd, rest=None):
        conexao, tamanho = ftplib.FTP.ntransfercmd(self, cmd, rest)
        if self.dados_com_tls:
            conexao = self.context.wrap_socket(conexao, server_hostname=self.host, session=self.sock.session)
        return conexao, tamanho


def mapear(filamentos, mapa, lugares):
    """Confere o filamento escolhido para cada cor do arquivo e monta o que a impressora espera.

    filamentos: [{"id", "tipo", "cor"}] da mesa; mapa: {"1": lugar}; lugares: os da situação da impressora.
    Devolve (usa_ams, ams_mapping, ams_mapping2).
    """
    if not filamentos:
        raise ErroImpressora("O arquivo não diz qual filamento usa. Fatie de novo no Bambu Studio.")
    por_lugar = {l["lugar"]: l for l in lugares}
    escolhas = {}
    for f in filamentos:
        lugar = mapa.get(str(f["id"]))
        if isinstance(lugar, bool) or not isinstance(lugar, int) or lugar not in por_lugar:
            raise ErroImpressora(f"Falta escolher de onde sai o filamento {f['id']} do arquivo.")
        carregado = por_lugar[lugar]
        if not carregado["tipo"]:
            raise ErroImpressora(f"A impressora não sabe o filamento de {carregado['nome']}. Escolha o material na tela dela e tente de novo.")
        if not f["tipo"]:
            raise ErroImpressora("O arquivo não diz o material do filamento. Fatie de novo no Bambu Studio.")
        if _material(carregado["tipo"]) != _material(f["tipo"]):
            raise ErroImpressora(f"O arquivo pede {f['tipo']}, mas em {carregado['nome']} está {carregado['tipo']}.")
        escolhas[f["id"]] = lugar
    externos = [l for l in escolhas.values() if l == CARRETEL_EXTERNO]
    if externos and len(escolhas) > 1:
        raise ErroImpressora("O carretel de fora só serve para impressão de uma cor.")
    fila = [escolhas.get(i, -1) for i in range(1, max(escolhas) + 1)]
    plano = [-1 if l in (-1, CARRETEL_EXTERNO) else l for l in fila]
    detalhe = [
        {"ams_id": 255, "slot_id": 255} if l == -1 else {"ams_id": 255, "slot_id": 0} if l == CARRETEL_EXTERNO else {"ams_id": l // 4, "slot_id": l % 4}
        for l in fila
    ]
    return not externos, plano, detalhe


def _material(tipo):
    # PLA e PLA-CF são materiais diferentes: compara o nome inteiro
    return " ".join(tipo.upper().split())


class Impressora:
    def __init__(self, ip, serial, codigo, certificados, dados_sem_tls=False, porta_mqtt=8883, porta_ftp=990):
        import paho.mqtt.client as mqtt  # só aqui, para a simulação rodar sem instalar nada

        self.ip, self.codigo, self.porta_ftp = ip, codigo, porta_ftp
        self.dados_sem_tls, self._contexto = dados_sem_tls, _tls(certificados)
        self.estado, self.visto, self.recusa = {}, 0.0, ""
        self._trava = threading.Lock()
        self._pedir, self._ouvir = f"device/{serial}/request", f"device/{serial}/report"
        self._mqtt = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, protocol=mqtt.MQTTv311)
        self._mqtt.username_pw_set(USUARIO, codigo)
        self._mqtt.tls_set_context(self._contexto)
        self._mqtt.on_connect = self._conectou
        self._mqtt.on_message = self._chegou
        self._mqtt.reconnect_delay_set(2, 60)
        self._mqtt.connect_async(ip, porta_mqtt, keepalive=30)
        self._mqtt.loop_start()

    def _conectou(self, cliente, _dados, _flags, motivo, _props):
        if motivo.is_failure:
            return
        cliente.subscribe(self._ouvir)
        # A A1 só manda o que mudou; pede o retrato completo ao conectar
        cliente.publish(self._pedir, json.dumps({"pushing": {"sequence_id": "0", "command": "pushall"}}))

    def _chegou(self, _cliente, _dados, mensagem):
        try:
            p = json.loads(mensagem.payload).get("print")
        except (ValueError, AttributeError):
            return
        if not isinstance(p, dict):
            return
        with self._trava:
            self.visto = time.monotonic()
            if p.get("command") == "project_file" and str(p.get("result", "")).lower() in ("fail", "failed"):
                self.recusa = str(p.get("reason") or p.get("err_code") or "sem motivo informado")
            if p.get("command", "push_status") == "push_status":
                self.estado.update(p)

    def fechar(self):
        self._mqtt.loop_stop()
        self._mqtt.disconnect()

    def _comando(self, corpo):
        # qos 0 de propósito: com qos 1, um comando sem confirmação seria reenviado sozinho quando a rede voltasse,
        # e uma impressão poderia começar horas depois. Quem confirma é o estado que a impressora manda.
        if not self._mqtt.is_connected() or self._mqtt.publish(self._pedir, json.dumps({"print": corpo}), qos=0).rc != 0:
            raise ErroImpressora("A conexão com a impressora caiu na hora de mandar o comando.")

    # ---------- O que o resto do programa usa ----------
    def situacao(self):
        """Resumo do estado, no formato que a oficina mostra."""
        with self._trava:
            e, visto = dict(self.estado), self.visto
        conectada = self._mqtt.is_connected() and "gcode_state" in e and time.monotonic() - visto < 90
        lugares = []
        for unidade in (e.get("ams") or {}).get("ams") or []:
            for t in unidade.get("tray") or []:
                numero = int(unidade.get("id", 0)) * 4 + int(t.get("id", 0))
                lugares.append(_lugar(numero, f"AMS {numero + 1}", t))
        lugares.append(_lugar(CARRETEL_EXTERNO, "Carretel de fora", e.get("vt_tray") or {}))
        return {
            "conectada": conectada,
            "estado": SITUACOES.get(e.get("gcode_state"), "desconhecido") if conectada else "sem conexão",
            "gcode_state": e.get("gcode_state") or "",
            "trabalho": e.get("subtask_name") or "",
            "progresso": _inteiro(e.get("mc_percent")) or 0,
            "restante_min": _inteiro(e.get("mc_remaining_time")),
            "bico": str(e.get("nozzle_diameter") or ""),
            "temp_bico": _inteiro(e.get("nozzle_temper")),
            "temp_mesa": _inteiro(e.get("bed_temper")),
            "erro": _inteiro(e.get("print_error")) or 0,
            "lugares": lugares,
        }

    def enviar(self, caminho, nome):
        """Copia o arquivo para o cartão da impressora e confere o tamanho."""
        try:
            self._subir(caminho, nome, not self.dados_sem_tls)
        except ssl.SSLCertVerificationError:
            raise ErroImpressora("O certificado da impressora mudou. Se foi atualização ou troca dela, rode com --configurar.") from None
        except (OSError, EOFError, ftplib.Error) as e:
            if str(e).startswith("530"):
                raise ErroImpressora("A impressora recusou o código de acesso. Confira o código na tela dela.") from None
            raise ErroImpressora(f'Não consegui copiar o arquivo para a impressora. Confira o cartão microSD e veja "Se a cópia do arquivo falhar" no LEIA-ME. ({e})') from None

    def _subir(self, caminho, nome, com_tls):
        tamanho = os.path.getsize(caminho)
        ftp = _FTPS(self._contexto, com_tls)
        try:
            ftp.connect(self.ip, self.porta_ftp)
            ftp.login(USUARIO, self.codigo)  # FTP_TLS.login só negocia TLS quando o canal ainda não tem
            if com_tls:
                ftp.prot_p()
            else:
                ftp.voidcmd("PBSZ 0")  # pedido pela norma antes do PROT; prot_p já manda sozinho
                ftp.prot_c()
            ftp.voidcmd("TYPE I")
            with open(caminho, "rb") as f, ftp.transfercmd(f"STOR /{nome}") as canal:
                while parte := f.read(64 * 1024):
                    canal.sendall(parte)
            try:
                ftp.voidresp()
            except (OSError, EOFError, ftplib.Error):
                pass  # algumas versões cortam a confirmação; quem decide é o tamanho do arquivo lá
            if ftp.size(f"/{nome}") != tamanho:
                raise OSError("o arquivo chegou incompleto")
        finally:
            ftp.close()

    def imprimir(self, nome, trabalho, mesa, usa_ams, plano, detalhe):
        if self.situacao()["estado"] != "livre":
            raise ErroImpressora("A impressora está ocupada ou sem conexão.")
        with self._trava:
            self.recusa = ""
        numero = str(int(time.time() * 1000) % 2_147_483_647 or 1)
        self._comando({
            "sequence_id": "20000", "command": "project_file", "param": f"Metadata/plate_{mesa}.gcode",
            "url": f"file:///sdcard/{nome}", "file": nome, "md5": "", "subtask_name": trabalho,
            "project_id": numero, "subtask_id": numero, "task_id": numero, "profile_id": "0",
            "bed_type": "auto", "bed_leveling": True, "auto_bed_leveling": 1, "flow_cali": False, "extrude_cali_flag": 2,
            "vibration_cali": True, "layer_inspect": False, "timelapse": False,
            "use_ams": usa_ams, "ams_mapping": plano, "ams_mapping2": detalhe,
        })

    def motivo_recusa(self):
        with self._trava:
            motivo = self.recusa
        if "verify" in motivo.lower():
            return "A impressora recusou o comando: o modo desenvolvedor está desligado."
        return f"A impressora recusou a impressão ({motivo})." if motivo else ""

    def parar(self):
        self._comando({"sequence_id": "0", "command": "stop", "param": ""})


def _inteiro(v):
    try:
        return round(float(v))
    except (TypeError, ValueError):
        return None


def _lugar(numero, nome, t):
    cor = str(t.get("tray_color") or "")[:6]
    return {"lugar": numero, "nome": nome, "tipo": t.get("tray_type") or "", "cor": f"#{cor}" if len(cor) == 6 and t.get("tray_type") else ""}


class SemImpressora:
    """Modo com o Bambu Handy: o programa fatia e abre no Bambu Studio, sem falar com a impressora."""

    def situacao(self):
        return {
            "conectada": False, "estado": "sem conexão", "gcode_state": "", "trabalho": "", "progresso": 0, "restante_min": None,
            "bico": "", "temp_bico": None, "temp_mesa": None, "erro": 0, "sem_envio": True, "lugares": [],
        }

    def fechar(self):
        pass


class ImpressoraSimulada:
    """Faz de conta que é uma A1 com AMS lite, para testar o site sem mexer na impressora."""

    def __init__(self, segundos=60):
        self.segundos, self.trabalho, self.inicio, self.fim = segundos, "", 0.0, "IDLE"

    def situacao(self):
        parte = min(1, (time.monotonic() - self.inicio) / self.segundos) if self.inicio else 0
        if self.inicio and parte >= 1:
            self.inicio, self.fim = 0.0, "FINISH"
        estado = "RUNNING" if self.inicio else self.fim
        cores = (("PLA", "FFFFFF"), ("PLA", "1A1A1A"), ("PLA", "FFC72C"), ("PLA", "E23B2E"))
        return {
            "conectada": True, "estado": SITUACOES[estado], "gcode_state": estado, "trabalho": self.trabalho,
            "progresso": round(parte * 100) if self.inicio else 100 if self.fim == "FINISH" else 0,
            "restante_min": round((1 - parte) * self.segundos / 60) if self.inicio else 0,
            "bico": "0.4", "temp_bico": 220 if self.inicio else 25, "temp_mesa": 65 if self.inicio else 25, "erro": 0, "simulada": True,
            "lugares": [_lugar(i, f"AMS {i + 1}", {"tray_type": t, "tray_color": c + "FF"}) for i, (t, c) in enumerate(cores)] + [_lugar(CARRETEL_EXTERNO, "Carretel de fora", {})],
        }

    def enviar(self, caminho, nome):
        time.sleep(0.2)

    def imprimir(self, nome, trabalho, mesa, usa_ams, plano, detalhe):
        self.trabalho, self.inicio = trabalho, time.monotonic()

    def motivo_recusa(self):
        return ""

    def parar(self):
        self.inicio, self.fim = 0.0, "FAILED"

    def fechar(self):
        pass
