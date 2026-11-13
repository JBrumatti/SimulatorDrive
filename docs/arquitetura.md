# Arquitetura do Thymio SmartDrive

```mermaid
flowchart LR
    D["Telemóvel · Driver"]
    C["iPhone 16 Pro · Camera"]
    B["Computador · FastAPI"]
    V["Processamento · OpenCV"]
    R["Thymio Wireless"]
    C -->|WebRTC · vídeo direto| D
    D <-->|WebSocket · controlo, estado e alertas| B
    C <-->|WebSocket · estado e sinalização| B
    C -->|HTTPS · amostras JPEG| B
    B -->|Último frame da sessão| V
    V -->|Deteções| B
    B <-->|TDM e dongle USB Wireless| R
```

## Aplicação web

React e TypeScript servem as duas funções a partir do mesmo URL. A página inicial pede um modo e um identificador de sessão. A vista Driver pede acesso à orientação através de um botão, recolhe a posição neutra para calibrar e converte a inclinação em `throttle` e `steering`. Mostra vídeo, estado e alertas, e mantém STOP acessível. A vista Camera pede acesso à câmara traseira e mostra se a transmissão está ativa.

## Controlo e paragem

O FastAPI mantém a associação entre Driver e Camera em memória. Cada sessão simulada pode ter o seu próprio estado. No modo físico, um único Driver tem autorização de marcha sobre o Thymio selecionado. O backend converte os comandos em alvos para as rodas. O programa local no Thymio fiscaliza a renovação dos comandos e os sensores IR, incluindo no caso de o computador perder a comunicação com o dongle.

O arranque e a reconexão deixam a marcha desarmada. STOP, perda do Driver, ausência de comandos válidos ou perda do vídeo durante a condução por inclinação fazem parar e desarmar. Com vídeo e controlos restabelecidos, o operador rearma a marcha explicitamente. Os alertas de trânsito são informativos no MVP.

## Vídeo e deteção

O backend encaminha a sinalização WebRTC. O vídeo de condução segue diretamente entre os dois telemóveis na rede local. A Camera envia cópias JPEG para o computador a uma frequência inicial de 5 FPS, ajustável após medição. A análise usa o frame mais recente por sessão e descarta trabalho antigo para preservar a atualidade dos alertas.

Para o primeiro detetor, usar um sinal STOP numa pista controlada. Começar por segmentar a cor vermelha em HSV e avaliar a forma. Decidir sobre um modelo treinado após medir falsos positivos e falhas. Semáforos e passadeiras ficam para etapas seguintes. [WebRTC](https://www.w3.org/TR/webrtc/), [Segmentação por cor no OpenCV](https://docs.opencv.org/4.x/df/d9d/tutorial_py_colorspaces.html)
