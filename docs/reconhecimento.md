# Reconhecimento visual no Driver

A Camera usa o modelo padrão EfficientDet-Lite0 INT8 através do MediaPipe. A inferência corre no telemóvel; o backend recebe apenas os resultados pelo WebSocket.

## Classes e limiar

- **STOP:** classe `stop sign`, com pontuação mínima inclusiva **0,40**.
- **Semáforo:** classe `traffic light`, com pontuação mínima inclusiva **0,40**. Mostra apenas **Semáforo detetado**, sem vermelho/amarelo/verde.
- **Passadeiras:** não existe essa classe no modelo padrão atual. O reconhecimento de placa portuguesa e de riscas do chão foi retirado. Não se usa `person` ou `zebra` como substituto; `zebra` é o animal. Para reconhecer sinais de passadeira com deteção aprendida será necessário um modelo treinado com essa classe.

Os nomes foram confirmados em `labels.txt`, associado ao ficheiro TFLite usado pelo projeto. A pontuação do modelo não garante que cada deteção corresponda a um sinal real.

O vídeo é analisado até cinco vezes por segundo. Duas análises positivas de fotogramas distintos confirmam cada classe; duas negativas limpam o aviso. Não há classificação por cor, forma nacional do sinal, triângulo branco ou faixas no chão. STOP e semáforo são informativos e não comandam o robô.

## Onde são feitas as chamadas

1. `frontend/src/pages/CameraMode.tsx` inicia `startTrafficDetection()` quando a captura tem `captureId`.
2. `frontend/src/services/trafficDetection.ts`, em `loadDetector()`, carrega MediaPipe 0.10.21 do jsDelivr e o modelo INT8 versão 1 de Google Cloud Storage.
3. `detector.detectForVideo(video, now)` devolve as deteções. O filtro aceita `stop sign` e `traffic light` a partir de 0,40.
4. `frontend/src/App.tsx` envia `traffic-detection`. O backend valida a mensagem em `backend/app/api/protocol.py` e publica o estado da sessão em `backend/app/session/manager.py`.
5. `frontend/src/components/AlertOverlay.tsx` apresenta os avisos no Driver. `trafficVision.ts` contém apenas os tipos e o estado vazio, sem heurísticas de imagem.

O modelo é carregado uma vez por ativação. Não há envio HTTP de imagens para um serviço externo por fotograma. O runtime e o modelo requerem Internet no carregamento inicial.

## Popups e limpeza

Os avisos ficam sobrepostos no canto superior esquerdo do vídeo, com posicionamento absoluto. O aparecimento de um cartão não altera a altura do vídeo, a largura/margem do painel ou a posição dos pedais. Os sensores/piscas mantêm-se à direita e o acelerador mantém a sua posição habitual.

Os relatórios renovam-se pelo menos a cada 500 ms. A perda de fotogramas limpa as deteções locais; dois segundos sem relatórios limpam os avisos no backend. Parar/desligar a Camera invalida a captura e os avisos antigos.

## Logs

O terminal do backend mostra início/fim da captura e mudanças de deteção, sem repetir flutuações de pontuação. Exemplo ilustrativo:

```text
INFO: Camera: sessao=pista captura=... seq=12 detecoes=STOP (modelo=43%) motivo=atualizacao.
INFO: Camera: sessao=pista captura=... seq=18 detecoes=semáforo detetado (modelo=51%) motivo=atualizacao.
INFO: Camera: sessao=pista captura=... seq=24 detecoes=nenhuma motivo=atualizacao.
```

## Executar

Para a demonstração Python independente, basta `python3 camera.py`. Usa as mesmas classes e limiar 0,40, com confirmação em dois fotogramas; não faz classificação de cor nem de passadeira. [Opções da demonstração](demo-efficientdet.md).

Para a aplicação, compilar com `npm --prefix frontend run build`, reiniciar o backend e recarregar Camera e Driver. Não foram criados/executados testes automatizados, conforme pedido do utilizador. A eficácia com os sinais reais continua por observar.
