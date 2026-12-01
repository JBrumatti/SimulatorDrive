# Reconhecimento visual no Driver

A Camera usa o MediaPipe no telemóvel com dois modelos. O EfficientDet-Lite0 INT8 reconhece STOP e semáforos. O modelo H7 reconhece a placa azul de passagem para peões. Pelo WebSocket seguem apenas os resultados da análise.

## Classes e limiar

- **STOP:** classe `stop sign`, com pontuação mínima inclusiva **0,40**.
- **Semáforo:** classe `traffic light`, com pontuação mínima inclusiva **0,40**. Mostra apenas **Semáforo detetado**, sem vermelho/amarelo/verde.
- **Sinal azul de passadeira H7:** classe `pedestrian crossing sign` do modelo `h7-v1.tflite`, com pontuação mínima inclusiva **0,56**. Mostra **Sinal de passadeira detetado** quando a altura visível da deteção atinge **15% do lado mais curto da imagem**, em paisagem ou retrato. O A16a triangular e as riscas no chão ficam fora desta deteção. [Referência do H7](https://diariodarepublica.pt/dr/legislacao-consolidada/decreto-regulamentar/1998-169035729-183375576).

As etiquetas estão incluídas nos ficheiros TFLite. A pontuação do modelo pode variar com a luz, o tamanho do sinal na imagem e o ângulo da câmara.

O vídeo é analisado até cinco vezes por segundo para STOP e semáforo e até três para o H7. Duas análises positivas de fotogramas distintos confirmam cada classe. Duas negativas limpam o aviso. Os avisos são informativos e não comandam o robô.

## Onde são feitas as chamadas

1. `frontend/src/pages/CameraMode.tsx` inicia `startTrafficDetection()` quando a captura tem `captureId`.
2. `frontend/src/services/trafficDetection.ts` carrega MediaPipe 0.10.21 do jsDelivr. O modelo de STOP e semáforo vem do Google Cloud Storage. O modelo H7 é incluído na compilação e servido pela própria aplicação em `/models/h7-v1.tflite`.
3. Cada detetor analisa a captura com o seu intervalo e limiar. O H7 recebe uma imagem de 320 × 320 com as proporções do fotograma preservadas. Se o modelo H7 falhar, a Camera limpa a deteção de passadeira e mostra que está indisponível. STOP e semáforo continuam a ser analisados pelo modelo padrão.
4. `frontend/src/App.tsx` envia `traffic-detection`. O backend valida a mensagem em `backend/app/api/protocol.py` e publica o estado da sessão em `backend/app/session/manager.py`.
5. `frontend/src/components/AlertOverlay.tsx` apresenta os avisos no Driver. `trafficVision.ts` contém apenas os tipos e o estado vazio, sem heurísticas de imagem.

Os modelos são carregados uma vez por ativação. O carregamento inicial do runtime e do modelo padrão requer acesso à Internet.

## Popups e limpeza

Os avisos ficam sobrepostos no canto superior esquerdo do vídeo, com posicionamento absoluto. O aparecimento de um cartão não altera a altura do vídeo, a largura/margem do painel ou a posição dos pedais. Os sensores/piscas mantêm-se à direita e o acelerador mantém a sua posição habitual.

Os relatórios renovam-se pelo menos a cada 500 ms. A perda de fotogramas limpa as deteções locais; dois segundos sem relatórios limpam os avisos no backend. Parar/desligar a Camera invalida a captura e os avisos antigos.

## Logs

O terminal do backend mostra início/fim da captura e mudanças de deteção, sem repetir flutuações de pontuação. Exemplo ilustrativo:

```text
INFO: Camera: sessao=pista captura=... seq=12 detecoes=STOP (modelo=43%) motivo=atualizacao.
INFO: Camera: sessao=pista captura=... seq=18 detecoes=semáforo detetado (modelo=51%); passadeira (sinal) motivo=atualizacao.
INFO: Camera: sessao=pista captura=... seq=24 detecoes=nenhuma motivo=atualizacao.
```

## Executar

Para a demonstração Python independente, basta `python3 camera.py`. Usa as mesmas classes e limiar 0,40, com confirmação em dois fotogramas; não faz classificação de cor nem de passadeira. [Opções da demonstração](demo-efficientdet.md).

Para a aplicação, compilar com `npm --prefix frontend run build`, reiniciar o backend e recarregar Camera e Driver.

## Modelo H7 e validação

O ficheiro `frontend/public/models/h7-v1.tflite` tem 179 509 bytes e SHA-256 `cbfb65115ed0eb948b094b9df5ed14abc18e8b7d545966960c3d50b4fbf86785`. Usa uma rede quantizada para localizar placas e um classificador do pictograma dentro do mesmo ficheiro. O treino usou imagens da componente polaca da European Traffic Sign Collection e variações sintéticas do H7 e de placas semelhantes. As amostras DFG da Eslovénia foram usadas na avaliação e calibração. [Dados de treino](https://huggingface.co/datasets/dsilbermann/european_traffic_signs), [imagem H7](https://commons.wikimedia.org/wiki/File:Portugal_road_sign_H7.svg) e [conjunto DFG](https://vicos.si/resources/dfg/).

Na avaliação do modelo, antes de aplicar o tamanho mínimo ao aviso, o Chrome em PC confirmou 9 de 10 H7 portugueses e não deu avisos em 15 controlos, incluindo pessoas, marcas no pavimento e placas semelhantes. Os clipes foram produzidos a partir de fotografias distintas reservadas para avaliação, com variações de enquadramento e iluminação. A placa iluminada de noite foi o caso falhado. A análise demorou 12,3 ms de mediana e 15,3 ms no percentil 95. O ensaio da aplicação em dois telemóveis com a placa da pista está pendente. [Exemplos do H7 nas ruas](https://ansr.pt/sites/default/files/2026-11/propostarevisao-notatecnicaansr-lrv-final-12-03-2026.pdf#page=21) e [casos diurnos e noturnos](https://www.soltrafego.pt/content/passadeira-segura).
