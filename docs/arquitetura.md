# Arquitetura do Thymio SmartDrive

```mermaid
flowchart LR
    D["Telemóvel · Driver"]
    C["Telemóvel · Camera"]
    N["ngrok · endpoint HTTPS"]
    B["Computador · FastAPI"]
    R["Thymio Wireless"]
    C -->|WebRTC · vídeo direto| D
    D <-->|HTTPS e WebSocket · controlo, estado e sinalização| N
    C <-->|HTTPS e WebSocket · estado e sinalização| N
    N <-->|Encaminhamento até localhost:8765| B
    B <-->|TDM e dongle USB Wireless| R
```

## Aplicação web

O FastAPI serve a aplicação React compilada, a API e o WebSocket na mesma origem. No computador, podes abrir a aplicação diretamente em localhost. Nos telemóveis, o ngrok fornece o URL HTTPS. [Guia de execução](ambiente.md).

A página pede um modo e um identificador de sessão. O Driver calibra uma posição neutra e a app converte a inclinação em `throttle` e `steering`. O Driver mostra o estado da sessão e o vídeo, com **STOP** disponível também em ecrã inteiro. A Camera usa a câmara traseira quando disponível e mostra a pré-visualização.

## Controlo e paragem

O FastAPI mantém a associação entre Driver e Camera em memória. Cada sessão simulada tem o seu próprio estado. No modo físico, um único Driver pode ter autorização sobre o Thymio selecionado. O backend envia os alvos para as rodas pelo TDM. O programa local no robô usa um temporizador para parar as rodas se deixar de receber atualizações válidas.

A marcha fica desarmada no arranque e após uma reconexão. **STOP**, perda do Driver, perda de entrada de inclinação ou ausência de comandos válidos provocam a paragem. A interface assinala a falta de vídeo. O bloqueio da marcha por perda de vídeo e a proteção local por proximidade fazem parte do trabalho previsto. [Plano de desenvolvimento](plano.md).

## Vídeo e deteção

O WebSocket encaminha a sinalização WebRTC. A imagem segue diretamente entre Camera e Driver. O tráfego da página e do WebSocket passa pelo ngrok, enquanto a ligação de vídeo depende de os dispositivos se conseguirem alcançar. [Vídeo WebRTC](specs/03-video-webrtc.md).

A etapa de visão prevê amostras JPEG da Camera, análise do frame mais recente de cada sessão e deteção inicial de sinais STOP por cor e forma. [Plano de alertas](plano.md#5-alertas-de-trânsito).
