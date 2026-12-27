"""Lê arquivos .3mf e fatia pela linha de comando do Bambu Studio (ou do OrcaSlicer), já para a A1."""
import glob
import json
import os
import platform
import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile

MODELO = "Bambu Lab A1"
MAQUINA = "Bambu Lab A1 0.4 nozzle"
PROCESSO = "0.20mm Standard @BBL A1"
FILAMENTO = "Bambu PLA Basic @BBL A1"
MESA = "Textured PEI Plate"
TEMPO_MAXIMO = 20 * 60
MAX_FILAMENTOS = 16
MAX_DESCOMPACTADO = 600 * 1024 * 1024


class ErroFatiar(Exception):
    """Problema com o arquivo ou com o fatiador, com um texto que faz sentido na oficina."""


# ---------- Leitura do .3mf ----------
def _abrir(caminho):
    try:
        z = zipfile.ZipFile(caminho)
    except zipfile.BadZipFile:
        raise ErroFatiar("O arquivo está corrompido ou não é um .3mf.") from None
    if sum(i.file_size for i in z.infolist()) > MAX_DESCOMPACTADO:
        z.close()
        raise ErroFatiar("O arquivo é grande demais para abrir com segurança.")
    return z


def esta_fatiado(caminho):
    if not zipfile.is_zipfile(caminho):
        return False
    with _abrir(caminho) as z:
        return any(re.fullmatch(r"Metadata/plate_\d+\.gcode", n) for n in z.namelist())


def ler_fatiado(caminho):
    """{"modelo", "bico", "mesas": [{"indice", "segundos", "gramas", "filamentos": [{"id", "tipo", "cor", "gramas"}]}]}"""
    with _abrir(caminho) as z:
        nomes = z.namelist()
        try:
            raiz = ET.fromstring(z.read("Metadata/slice_info.config"))
        except (KeyError, ET.ParseError):
            raise ErroFatiar("O arquivo não tem as informações do fatiamento.") from None
        mesas, modelo, bico = [], "", ""
        for p in raiz.iter("plate"):
            meta = {m.get("key"): m.get("value") for m in p.findall("metadata")}
            indice = int(meta.get("index") or 0)
            gcode = f"Metadata/plate_{indice}.gcode"
            if gcode not in nomes:
                continue
            with z.open(gcode) as g:
                config = _config_do_gcode(g)
            modelo = config.get("printer_model") or modelo
            bico = config.get("nozzle_diameter") or bico
            mesas.append({
                "indice": indice,
                "segundos": int(float(meta.get("prediction") or 0)),
                "gramas": round(float(meta.get("weight") or 0), 2),
                "filamentos": [{
                    "id": int(f.get("id")), "tipo": f.get("type") or "", "cor": (f.get("color") or "")[:7],
                    "gramas": round(float(f.get("used_g") or 0), 2),
                } for f in p.findall("filament")],
            })
    if not mesas:
        raise ErroFatiar("O arquivo não tem nenhuma mesa fatiada.")
    return {"modelo": modelo, "bico": bico.split(",")[0], "mesas": mesas}


def _config_do_gcode(arquivo):
    """Impressora e bico anotados nos comentários do gcode (no começo ou no fim, conforme o fatiador)."""
    achados = {}
    for linha in arquivo:
        if linha.startswith(b"; ") and b" = " in linha:
            chave, valor = linha[2:].decode("utf-8", "replace").split(" = ", 1)
            if chave in ("printer_model", "nozzle_diameter"):
                achados[chave] = valor.strip()
                if len(achados) == 2:
                    break
    return achados


def conferir_a1(info):
    if info["modelo"] != MODELO:
        raise ErroFatiar(f"O arquivo foi fatiado para {info['modelo'] or 'uma impressora desconhecida'}, não para a A1. Fatie de novo escolhendo a Bambu Lab A1.")


# ---------- Onde está o fatiador ----------
def achar_fatiador(escolhido=""):
    """(programa, pasta dos perfis da Bambu) ou None"""
    candidatos = [escolhido] if escolhido else []
    if not escolhido:
        sistema = platform.system()
        if sistema == "Windows":
            for base in filter(None, (os.environ.get("ProgramFiles"), os.environ.get("LOCALAPPDATA"))):
                candidatos += [os.path.join(base, "Bambu Studio", "bambu-studio.exe"), os.path.join(base, "OrcaSlicer", "orca-slicer.exe")]
        elif sistema == "Darwin":
            candidatos += ["/Applications/BambuStudio.app/Contents/MacOS/BambuStudio", "/Applications/OrcaSlicer.app/Contents/MacOS/OrcaSlicer"]
        candidatos += [shutil.which("bambu-studio"), shutil.which("orca-slicer")]
    for c in filter(None, candidatos):
        real = os.path.realpath(c)
        if not os.path.isfile(real):
            continue
        pasta = os.path.dirname(real)
        for perfis in (
            os.path.join(pasta, "resources", "profiles", "BBL"),
            os.path.join(pasta, "..", "Resources", "profiles", "BBL"),
            os.path.join(pasta, "..", "resources", "profiles", "BBL"),
            *glob.glob(os.path.join(pasta, "..", "share", "*", "profiles", "BBL")),
        ):
            if os.path.isdir(perfis):
                return c, os.path.normpath(perfis)
    return None


# ---------- Perfis ----------
def _indice(perfis, tipo):
    return {os.path.basename(f)[:-5]: f for f in glob.glob(os.path.join(glob.escape(perfis), tipo, "**", "*.json"), recursive=True)}


def _achatar(indice, nome):
    """A linha de comando não segue o "inherits" dos perfis: junta tudo num só."""
    if nome not in indice:
        raise ErroFatiar(f'Não achei o perfil "{nome}" no fatiador. Atualize o Bambu Studio ou corrija o nome na configuração.')
    with open(indice[nome], encoding="utf-8") as f:
        perfil = json.load(f)
    junto = _achatar(indice, perfil["inherits"]) if perfil.get("inherits") else {}
    for parte in perfil.get("include", []):
        junto.update({k: v for k, v in _achatar(indice, parte).items() if k.endswith("_gcode")})
    junto.update(perfil)
    junto.pop("inherits", None)
    junto.pop("include", None)
    junto["from"] = "system"
    return junto


def _projeto(maquina, processo, filamento, cores):
    """Configuração de projeto que o Bambu Studio espera achar dentro do .3mf (sem ela, ele fecha com erro)."""
    projeto = {**maquina, **processo}
    projeto.update({k: v * len(cores) for k, v in filamento.items() if isinstance(v, list)})
    for k in ("type", "instantiation", "setting_id", "description", "compatible_printers"):
        projeto.pop(k, None)
    projeto.update({
        "name": "project_settings", "from": "project", "version": "02.00.00.00",
        "printer_settings_id": maquina["name"], "print_settings_id": processo["name"],
        "filament_settings_id": [filamento["name"]] * len(cores), "filament_colour": cores,
    })
    return projeto


COR = r"#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?"


def _ler_projeto(caminho):
    """(configuração salva no .3mf, cores dos filamentos, quantos filamentos os objetos usam)"""
    with _abrir(caminho) as z:
        nomes = z.namelist()
        projeto, quantos = {}, 1
        if "Metadata/project_settings.config" in nomes:
            try:
                projeto = json.loads(z.read("Metadata/project_settings.config"))
            except ValueError:
                projeto = {}
        if "Metadata/model_settings.config" in nomes:
            usados = re.findall(rb'key="extruder"\s+value="(\d+)"', z.read("Metadata/model_settings.config"))
            quantos = max([1, *map(int, usados)])
        cores = [str(c) for c in projeto.get("filament_colour", []) if re.fullmatch(COR, str(c))]
        if not cores and "3D/3dmodel.model" in nomes:
            # 3MF que não saiu do Bambu Studio (como o do chaveiro): cores no padrão do formato, na ordem dos filamentos
            modelo = z.read("3D/3dmodel.model")
            cores = [c.decode() for c in re.findall(rb'<(?:\w+:)?color\s+color="(' + COR.encode() + rb')"', modelo)][:quantos]
    return projeto, cores, quantos


def _com_projeto(origem, destino, projeto):
    with _abrir(origem) as a, zipfile.ZipFile(destino, "w", zipfile.ZIP_DEFLATED) as b:
        for item in a.infolist():
            if item.filename != "Metadata/project_settings.config":
                b.writestr(item.filename, a.read(item))
        b.writestr("Metadata/project_settings.config", json.dumps(projeto))


# ---------- Fatiar ----------
def fatiar(origem, destino, escolhido="", processo=PROCESSO, filamento=FILAMENTO):
    """Fatia todas as mesas de um .3mf ou .stl para a A1 e devolve o mesmo que ler_fatiado."""
    achado = achar_fatiador(escolhido)
    if not achado:
        raise ErroFatiar("Não achei o Bambu Studio neste computador. Instale, ou mande o arquivo já fatiado.")
    programa, perfis = achado
    with tempfile.TemporaryDirectory(prefix="hpr-") as pasta:
        eh_3mf = zipfile.is_zipfile(origem)
        entrada = os.path.join(pasta, "entrada.3mf" if eh_3mf else "entrada.stl")
        args = []
        projeto, cores, quantos = _ler_projeto(origem) if eh_3mf else ({}, [], 1)
        if projeto.get("printer_model") == MODELO and projeto.get("printer_settings_id"):
            shutil.copyfile(origem, entrada)  # projeto salvo por vocês para a A1: respeita as escolhas dele
        else:
            m = _achatar(_indice(perfis, "machine"), MAQUINA)
            p = _achatar(_indice(perfis, "process"), processo)
            f = _achatar(_indice(perfis, "filament"), filamento)
            cores += ["#FFFFFF"] * (quantos - len(cores))
            if len(cores) > MAX_FILAMENTOS:
                raise ErroFatiar(f"O arquivo usa {len(cores)} filamentos, mais do que a A1 aceita.")
            if eh_3mf:
                _com_projeto(origem, entrada, _projeto(m, p, f, cores))
            else:
                shutil.copyfile(origem, entrada)
            for nome, perfil in (("m", m), ("p", p), ("f", f)):
                with open(os.path.join(pasta, nome + ".json"), "w", encoding="utf-8") as saida:
                    json.dump(perfil, saida)
            args = ["--curr-bed-type", MESA, "--filament-colour", ";".join(cores), "--load-settings", "m.json;p.json", "--load-filaments", ";".join(["f.json"] * len(cores))]
        os.mkdir(os.path.join(pasta, "saida"))
        pronto = os.path.join(pasta, "saida", "pronto.3mf")
        # Primeiro com as peças onde o arquivo colocou; se não couber na mesa, deixa o fatiador arrumar
        tentativas = [["--arrange", "1"]] if not eh_3mf else [[], ["--arrange", "1"]] if args else [[]]
        for arrumar in tentativas:
            comando = [programa, "--slice", "0", *arrumar, *args, "--allow-newer-file", "--outputdir", "saida", "--export-3mf", "pronto.3mf", os.path.basename(entrada)]
            try:
                r = subprocess.run(comando, cwd=pasta, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=TEMPO_MAXIMO)
            except subprocess.TimeoutExpired:
                raise ErroFatiar("O fatiamento demorou demais e foi interrompido.") from None
            if r.returncode == 0 and os.path.isfile(pronto):
                break
        else:
            raise ErroFatiar(f"O fatiador não conseguiu preparar o arquivo ({_motivo(pasta) or f'código {r.returncode}'}). Abra no Bambu Studio, fatie e mande de novo.")
        info = ler_fatiado(pronto)
        conferir_a1(info)
        shutil.move(pronto, destino)
        return info


def _motivo(pasta):
    try:
        with open(os.path.join(pasta, "saida", "result.json"), encoding="utf-8") as f:
            return str(json.load(f).get("error_string") or "")[:200]
    except (OSError, ValueError):
        return ""
