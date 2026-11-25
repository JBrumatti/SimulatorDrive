# Thymio SmartDrive

Aplicação web para conduzir um Thymio Wireless em primeira pessoa. No modo **Driver**, vês o vídeo, inclinas o telemóvel para avançar, recuar ou virar e podes acionar o **STOP**. No modo **Camera**, um segundo telemóvel transmite a imagem da câmara traseira. Os dois modos têm uma vista em ecrã inteiro.

A aplicação usa o Thymio Device Manager (TDM) e um dongle USB Wireless emparelhado com o robô.

## Arrancar o projeto

Liga o dongle e abre o Thymio Suite. Na raiz do repositório, com Python 3.10+ e Node.js 22.12+ instalados, prepara o frontend e consulta o ID do robô no TDM.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
npm --prefix frontend ci
npm --prefix frontend run build
.venv/bin/python -m tdmclient list --tdmaddr=127.0.0.1
```

Se ainda não tens um ficheiro `.env` na raiz, copia `.env.example` para `.env`. Define `SMARTDRIVE_TDM_NODE_ID` com o identificador do Thymio Wireless e, se quiseres ajustar a velocidade, define `SMARTDRIVE_THYMIO_BASE_SPEED`. Se tens `SMARTDRIVE_ROBOT_MODE` definido numa configuração antiga, remove-o.

```bash
.venv/bin/python -m uvicorn app.main:app --app-dir backend \
  --host 127.0.0.1 --port 8765 --proxy-headers --forwarded-allow-ips 127.0.0.1
```

No computador, abre <http://127.0.0.1:8765>. Para usar a câmara e os sensores nos telemóveis, abre um túnel HTTPS com acesso reservado à equipa. [Configuração do ngrok](docs/ambiente.md#acesso-nos-telemóveis-com-ngrok).

Abre o mesmo URL HTTPS do ngrok nos dois telemóveis. Entra como **Camera** num e **Driver** no outro, usando o mesmo identificador de sessão. Na Camera, toca em **Ativar câmara**. O FastAPI serve a página, a API e o WebSocket na mesma porta. Neste fluxo, o Vite compila o frontend durante `npm run build`.

No Driver, coloca o telemóvel de pé em paisagem, com o lado comprido na horizontal e o ecrã virado para ti. Ativa a inclinação e arma a marcha nessa posição. O Thymio fica parado até inclinares o telemóvel para avançar ou recuar. Para o primeiro ensaio, mantém as rodas levantadas. [Guia de execução e comandos para Windows](docs/ambiente.md).

Quando a Camera confirma um sinal STOP, aparece **Sinal STOP detetado** na Camera e sobre o vídeo do Driver, incluindo em ecrã inteiro. O aviso desaparece quando o sinal deixa de ser detetado. A deteção é informativa; para parar o robô, usa **STOP**. No primeiro arranque, a Camera precisa de acesso à Internet para carregar o modelo de visão. Se esse carregamento falhar, mostra **Deteção STOP indisponível** e o vídeo continua disponível. [Funcionamento da deteção](docs/protocolo.md#deteção-de-sinais-stop).

## Painel do servidor

Para arrancar com o painel, usa `backend.app.monitor` no lugar do comando `uvicorn` acima. Se já arrancaste o servidor, encerra-o com `Ctrl+C` para libertar a porta `8765`. O painel abre em `127.0.0.1:8766` e o ngrok continua a usar a porta `8765`. [Comandos para arrancar com o painel](docs/ambiente.md#painel-do-servidor).

No painel podes acompanhar as sessões, a telemetria, o estado do Thymio e as últimas 30 linhas do log de bancada. Usa **Ver câmara** na sessão selecionada para receber vídeo no PC por uma ligação WebRTC própria.

## Documentação

- [Arquitetura](docs/arquitetura.md) — aplicação, túnel, WebRTC e controlo do robô.
- [Protocolo](docs/protocolo.md) — ligações e mensagens entre o frontend e o FastAPI.
- [Plano de desenvolvimento](docs/plano.md) — etapas e trabalho pendente.
- [Validação](docs/validacao.md) — ensaios em bancada, latência e demonstração.
