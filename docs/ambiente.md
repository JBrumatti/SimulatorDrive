# Ambiente de desenvolvimento

## Ferramentas

Usar Python 3.10 ou superior e Node.js 22.12 ou superior com npm. Para o ensaio físico, preparar o Thymio Wireless, o dongle USB emparelhado, o computador e dois telemóveis na mesma rede Wi-Fi. Confirmar o acesso à câmara e aos sensores no Safari antes da demonstração. [Vite](https://vite.dev/guide/), [Device Orientation](https://www.w3.org/TR/orientation-event/), [Media Capture](https://www.w3.org/TR/mediacapture-streams/)

A partir da raiz do projeto:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements-dev.txt
npm --prefix frontend ci
cp .env.example .env
```

Na etapa de integração do Thymio, instalar `backend/requirements-hardware.txt`. Na etapa de visão, instalar `backend/requirements-vision.txt` no mesmo ambiente virtual. Cada ficheiro inclui as dependências base.

## Variáveis propostas

O ficheiro `.env.example` contém os valores iniciais que `backend/app/config.py` deverá ler de `os.environ` quando for implementado. Os comandos abaixo exportam as variáveis para o processo do backend.

| Variável | Valor inicial | Uso |
| --- | --- | --- |
| `SMARTDRIVE_ROBOT_MODE` | `simulated` | Seleciona o adaptador. A etapa física acrescenta `thymio`. |
| `SMARTDRIVE_WATCHDOG_MS` | `300` | Prazo máximo inicial sem comando de marcha válido no backend. O temporizador Aseba precisa do seu próprio valor e ensaio. |
| `SMARTDRIVE_VISION_ENABLED` | `false` | Ativa a receção de frames e o processamento de visão depois de implementados. |
| `SMARTDRIVE_TDM_NODE_ID` | Opcional | Identifica o Thymio emparelhado a usar no modo físico. |

## Execução prevista no computador

Depois de implementar `app` em `backend/app/main.py`, correr o backend a partir da raiz:

```bash
source .venv/bin/activate
set -a
source .env
set +a
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000 --reload
```

Noutro terminal, correr `npm --prefix frontend run dev`. Abrir `http://127.0.0.1:5173`. O Vite já está configurado para encaminhar `/api`, incluindo WebSocket, para a porta 8000. A entrada React está reservada para a primeira etapa.

## Execução prevista nos telemóveis

Depois de o FastAPI servir `frontend/dist`, gerar a build com `npm --prefix frontend run build`. Para HTTPS local, criar um certificado para o IP do computador usando uma CA de desenvolvimento, por exemplo com `mkcert`. Instalar apenas o certificado público da CA nos telemóveis de teste e ativar a confiança SSL/TLS nas definições do iOS. Guardar a chave privada da CA no computador. [mkcert](https://github.com/FiloSottile/mkcert), [Apple Support](https://support.apple.com/en-us/102390)

```bash
mkdir -p certs
# Trocar 192.168.1.20 pelo IP do computador na rede de teste.
mkcert -cert-file certs/smartdrive.pem -key-file certs/smartdrive-key.pem 192.168.1.20
python -m uvicorn app.main:app --app-dir backend --host 192.168.1.20 --port 8443 \
  --ssl-certfile certs/smartdrive.pem --ssl-keyfile certs/smartdrive-key.pem
```

Correr o comando no terminal com o ambiente virtual e as variáveis exportadas. Abrir `https://192.168.1.20:8443` no Safari dos dois telemóveis e usar o mesmo identificador de sessão. Usar uma rede de desenvolvimento privada, pois o identificador de sessão serve para emparelhar os dispositivos. Se ambos abrem a página mas o vídeo falha, verificar se a rede Wi-Fi permite comunicação direta entre clientes. A pasta `certs/` e o ficheiro `.env` estão no `.gitignore`.

## Thymio Wireless

Ligar o dongle, abrir o Thymio Suite e confirmar que o Thymio Device Manager reconhece o robô. Identificar o nó antes de preencher `SMARTDRIVE_TDM_NODE_ID`. Fechar os editores ou programas que tenham adquirido o nó, para que o backend o possa bloquear. O primeiro ensaio de motores é feito com as rodas levantadas. [Cliente TDM da EPFL](https://github.com/epfl-mobots/tdm-python)
