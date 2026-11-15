# Thymio SmartDrive

Aplicação web para conduzir um Thymio Wireless em primeira pessoa. No modo **Driver**, vês o vídeo, conduzes por inclinação e podes acionar o **STOP**. No modo **Camera**, um segundo telemóvel transmite a imagem da câmara traseira. Os dois modos têm uma vista em ecrã inteiro.

O modo simulado permite testar a sessão, o vídeo e os comandos sem equipamento. O modo físico usa o Thymio Device Manager e um dongle USB Wireless ligado ao computador.

## Arrancar o projeto

Na raiz do repositório, com Python 3.10+ e Node.js 22.12+ instalados, prepara o frontend e arranca o simulador.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
npm --prefix frontend ci
npm --prefix frontend run build
SMARTDRIVE_ROBOT_MODE=simulated .venv/bin/python -m uvicorn app.main:app --app-dir backend \
  --host 127.0.0.1 --port 8765 --proxy-headers --forwarded-allow-ips 127.0.0.1
```

No computador, abre <http://127.0.0.1:8765>. Para usar a câmara e os sensores nos telemóveis, abre um túnel noutro terminal com o ngrok já autenticado.

```bash
ngrok http http://127.0.0.1:8765
```

Abre o mesmo URL HTTPS do ngrok nos dois telemóveis. Entra como **Camera** num e **Driver** no outro, usando o mesmo identificador de sessão. Na Camera, toca em **Ativar câmara**. O FastAPI serve a página, a API e o WebSocket na mesma porta. Neste fluxo, o Vite compila o frontend durante `npm run build`.

O guia inclui os comandos para Windows, os ensaios de vídeo e inclinação e a configuração para o Thymio físico. [Guia de execução](docs/ambiente.md).

## Painel do servidor

Para arrancar com o painel, usa `backend.app.monitor` no lugar do comando `uvicorn` acima. Se já arrancaste o servidor, encerra-o com `Ctrl+C` para libertar a porta `8765`. O painel abre em `127.0.0.1:8766` e o ngrok continua a usar a porta `8765`. [Comandos para arrancar com o painel](docs/ambiente.md#painel-do-servidor).

No painel podes acompanhar as sessões, a telemetria, o estado do Thymio e as últimas 30 linhas do log de bancada. Usa **Ver câmara** na sessão selecionada para receber vídeo no PC por uma ligação WebRTC própria.

## Documentação

- [Arquitetura](docs/arquitetura.md) — aplicação, túnel, WebRTC e controlo do robô.
- [Protocolo](docs/protocolo.md) — ligações e mensagens entre o frontend e o FastAPI.
- [Plano de desenvolvimento](docs/plano.md) — etapas e trabalho pendente.
- [Validação](docs/validacao.md) — ensaios em bancada, latência e demonstração.
