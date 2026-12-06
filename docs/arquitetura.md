# Arquitetura do Thymio SmartDrive

As [figuras da pipeline para o relatório](../../relatorio-smartdrive/README.md) estão disponíveis
em SVG e PNG, em português e inglês, com legendas e fonte editável.

```mermaid
flowchart LR
    D["Telemóvel · Driver"]
    C["Telemóvel · Camera"]
    N["ngrok · endpoint HTTPS"]
    B["Computador · FastAPI"]
    R["Thymio físico"]
    P["PC · painel local"]
    L["Ficheiro de log de bancada"]
    C -->|WebRTC · vídeo direto| D
    C -->|WebRTC · pré-visualização direta| P
    D <-->|HTTPS e WebSocket · controlo, estado e sinalização| N
    C <-->|HTTPS e WebSocket · deteções, estado e sinalização| N
    N <-->|Encaminhamento até localhost:8765| B
    B <-->|TDM e USB direto ou Wireless| R
    B <-->|HTTP e WebSocket · localhost:8766| P
    L -->|Leitura das últimas 30 linhas| B
```

## Aplicação web

O FastAPI serve a aplicação React compilada, a API e o WebSocket na mesma origem. No computador, podes abrir a aplicação diretamente em localhost. Nos telemóveis, o ngrok fornece o URL HTTPS. [Guia de execução](ambiente.md).

A página pede um modo e um identificador de sessão. Os pedais progressivos do Driver definem `throttle` e a inclinação lateral do telemóvel em paisagem define `steering`. O primeiro gesto num pedal pede automaticamente a autorização de marcha. O Driver apresenta vídeo, sensores, avisos, piscas, buzina e pedais, incluindo em ecrã inteiro horizontal. A Camera usa a câmara traseira quando disponível e mostra a pré-visualização.

## Painel local

Ao arrancar com `backend.app.monitor`, o mesmo processo serve a aplicação dos telemóveis em `127.0.0.1:8765` e o painel em `127.0.0.1:8766`. As duas portas partilham o gestor de sessões e o controlador do Thymio. O ngrok encaminha para a porta da aplicação dos telemóveis.

O WebSocket local `/api/monitor/ws` fornece o estado das sessões, o estado do Thymio e as últimas 30 linhas do log de bancada. Cada reconexão recebe o estado atual completo. Entre reconexões, o servidor envia as alterações e encaminha a sinalização de **Ver câmara**. [Protocolo do painel](protocolo.md#painel-local).

## Controlo e paragem

O FastAPI mantém a associação entre Driver e Camera em memória. Todas as sessões partilham um único Thymio físico, com ligação USB ou Wireless escolhida no terminal antes de iniciar o controlador. `SMARTDRIVE_THYMIO_CONNECTION` permite fixar o modo; os IDs opcionais por modo ou a seleção no TDM fixam o nó para essa execução. O ID antigo `SMARTDRIVE_TDM_NODE_ID` continua como alternativa Wireless. Um único Driver pode ter autorização de marcha. O backend envia alvos positivos para avançar, negativos para recuar e espera pela confirmação de alvos a zero antes de inverter. O programa local no robô usa um temporizador para parar as rodas se deixar de receber atualizações válidas.

A marcha fica desarmada no arranque e após uma reconexão. Perda do Driver, perda de entrada de inclinação ou ausência de comandos válidos provocam a paragem. O backend também aplica as regras de vermelho confirmado e proximidade descritas no [guia de reconhecimento](reconhecimento.md) e no [guia de execução](ambiente.md). A interface assinala a falta de vídeo; o bloqueio da marcha por perda de vídeo continua previsto. [Plano de desenvolvimento](plano.md).

## Vídeo e deteção

O vídeo segue diretamente da Camera para o Driver. Quando o painel pede a pré-visualização, a Camera reutiliza a captura e abre uma segunda ligação direta ao PC, mesmo que a sessão tenha apenas a Camera. A sinalização passa pelo servidor. O ngrok transporta a página e o WebSocket dos telemóveis. [Vídeo WebRTC](protocolo.md#sinalização-webrtc).

A inferência corre no telemóvel Camera através de MediaPipe. O EfficientDet-Lite0 reconhece STOP e semáforos; um modelo próprio reconhece o sinal azul H7 de passadeira. A Camera faz também a leitura da cor do semáforo e a confirmação temporal. Pelo WebSocket seguem resultados estruturados, sem envio de fotogramas para reconhecimento no backend. [Funcionamento da visão](reconhecimento.md).
