# Reconhecimento visual no Driver

A Camera usa o MediaPipe no telemóvel com dois modelos. O EfficientDet-Lite0 INT8 reconhece STOP e indica a presença de semáforos. O modelo H7 reconhece a placa azul de passagem para peões. A cor do semáforo vem de um detetor próprio para o [semáforo impresso em papel](#semáforo-impresso-em-papel). Pelo WebSocket seguem apenas os resultados da análise.

## Classes e limiar

- **STOP:** classe `stop sign`, com pontuação mínima inclusiva **0,40**.
- **Semáforo:** a cor é lida pelo detetor de semáforo impresso (`paperTrafficLight.ts`), sem depender do modelo COCO. Procura uma lâmpada acesa e redonda dentro de uma caixa escura, com as outras duas lâmpadas apagadas e papel claro à volta. A cor tem de concordar com a posição: vermelho em cima, amarelo ao centro e verde em baixo, ou da esquerda para a direita num semáforo horizontal. A classe `traffic light` do COCO, com pontuação mínima **0,40**, e um semáforo encontrado sem cor confirmada dão apenas o aviso **Semáforo detetado**.
- **Sinal azul de passadeira H7:** classe `pedestrian crossing sign` do modelo `h7-v1.tflite`, com pontuação mínima inclusiva **0,56**. Mostra **Sinal de passadeira detetado** quando a altura visível da deteção atinge **15% do lado mais curto da imagem**, em paisagem ou retrato. O A16a triangular e as riscas no chão ficam fora desta deteção. [Referência do H7](https://diariodarepublica.pt/dr/legislacao-consolidada/decreto-regulamentar/1998-169035729-183375576).

As etiquetas estão incluídas nos ficheiros TFLite. A pontuação do modelo pode variar com a luz, o tamanho do sinal na imagem e o ângulo da câmara.

O vídeo é analisado até cinco vezes por segundo para STOP e semáforo e até três para o H7. Duas análises positivas de fotogramas distintos confirmam cada classe. Duas negativas limpam o aviso de presença. A cor é confirmada quando duas das últimas três análises do mesmo semáforo a leem. Uma leitura isolada de outra cor não muda a cor mostrada. Até três análises seguidas sem o semáforo (cerca de 0,6 s, por exemplo com a mão à frente da folha) mantêm a cor confirmada. À quarta falha, a cor é limpa. O semáforo é considerado o mesmo enquanto o centro da caixa se desloca menos de metade do seu tamanho.

## Onde são feitas as chamadas

1. `frontend/src/pages/CameraMode.tsx` inicia `startTrafficDetection()` quando a captura tem `captureId`.
2. `frontend/src/services/trafficDetection.ts` carrega MediaPipe 0.10.21 do jsDelivr. O modelo de STOP e semáforo vem do Google Cloud Storage. O modelo H7 é incluído na compilação e servido pela própria aplicação em `/models/h7-v1.tflite`.
3. Cada detetor analisa a captura com o seu intervalo e limiar. O H7 recebe uma imagem de 320 × 320 com as proporções do fotograma preservadas. Se o modelo H7 falhar, a Camera limpa a deteção de passadeira e mostra que está indisponível. STOP e semáforo continuam a ser analisados pelo modelo padrão.
4. `frontend/src/App.tsx` envia `traffic-detection`. O backend valida a mensagem em `backend/app/api/protocol.py` e publica o estado da sessão em `backend/app/session/manager.py`.
5. `frontend/src/components/AlertOverlay.tsx` apresenta os avisos no Driver. Em cada análise do modelo padrão, `trafficLight.ts` copia o fotograma para 320 px no lado maior, chama `detectPaperTrafficLights()`, seleciona um semáforo e verifica a continuidade da deteção entre fotogramas.

Os modelos são carregados uma vez por ativação. O carregamento inicial do runtime e do modelo padrão requer acesso à Internet.

## Paragem no vermelho

O backend considera os semáforos cujo centro da caixa está entre 25% e 75% da largura e nos 75% superiores do fotograma. A Camera dá prioridade a uma deteção nessa zona. Se houver várias candidatas na zona, publica o aviso de presença. Para a travagem, o maior lado visível da caixa, em píxeis, tem de ocupar pelo menos `SMARTDRIVE_TRAFFIC_LIGHT_MIN_SIZE` do lado mais curto do fotograma. O valor inicial é `0.12` (12%).

O vermelho confirmado nessa zona bloqueia o avanço da sessão. Se houver avanço pedido, em envio ou confirmado, o controlador revoga a autorização de marcha e envia `sd_stop` pelo TDM. O Driver e o painel mostram o motivo e o estado da confirmação. A partir de zero confirmado, um novo gesto no **Travão / Ré** permite recuar. O amarelo e a perda da leitura mantêm um bloqueio já ativo. O verde confirmado na mesma zona liberta o avanço, se o seu tamanho for pelo menos metade do último vermelho visto. Não tem de ser a mesma deteção nem estar na mesma posição, porque as folhas são trocadas à mão e cada aproximação tem um só semáforo. Um verde pequeno, mais distante, não liberta. O Driver volta a premir o acelerador para retomar.

Na primeira utilização, monta a Camera para a frente e usa um semáforo de três luzes a comandar cada aproximação. Começa com as rodas levantadas e confirma a sequência de avisos e a paragem. Na pista fechada, a baixa velocidade, observa a posição do robô em relação à linha. Se o vermelho só bloquear demasiado perto, reduz `SMARTDRIVE_TRAFFIC_LIGHT_MIN_SIZE` no `.env` e reinicia o backend. Aumenta-o se a paragem ocorrer demasiado cedo. O ângulo da câmara, o tamanho do semáforo, a luz e a velocidade afetam a distância efetiva. Mede-a na pista com a configuração usada. [Guia de ensaio pelo dongle](ambiente.md#ensaio-físico-pelo-dongle).

## Popups e limpeza

Os avisos ficam sobrepostos no canto superior esquerdo do vídeo, com posicionamento absoluto. O aparecimento de um cartão não altera a altura do vídeo, a largura/margem do painel ou a posição dos pedais. Os sensores/piscas mantêm-se à direita e o acelerador mantém a sua posição habitual.

Os relatórios renovam-se pelo menos a cada 500 ms enquanto há novos fotogramas. A perda de fotogramas limpa as deteções locais e dois segundos sem relatórios limpam os avisos de visão no backend. Parar ou desligar a Camera invalida a captura. Um bloqueio de avanço já ativo mantém-se na sessão até à confirmação do verde.

## Logs

O terminal do backend mostra início/fim da captura e mudanças de deteção, sem repetir flutuações de pontuação. Exemplo ilustrativo:

```text
INFO: Camera: sessao=pista captura=... seq=12 detecoes=STOP (modelo=43%) motivo=atualizacao.
INFO: Camera: sessao=pista captura=... seq=18 detecoes=semáforo vermelho (modelo=51%); passadeira (sinal) motivo=atualizacao.
INFO: Avanço bloqueado por vermelho: sessao=pista captura=... seq=18 semaforo=1 tamanho=0.135.
INFO: Paragem confirmada pelo Thymio: red-light
INFO: Camera: sessao=pista captura=... seq=31 detecoes=semáforo verde (modelo=100%) motivo=atualizacao.
INFO: Avanço desbloqueado por verde: sessao=pista captura=... seq=31 semaforo=2 tamanho=0.330 vermelho=0.390.
INFO: Camera: sessao=pista captura=... seq=40 detecoes=nenhuma motivo=atualizacao.
```

## Executar

Para a aplicação, compilar com `npm --prefix frontend run build`, reiniciar o backend e recarregar Camera e Driver.

## Semáforo impresso em papel

Imprime as três folhas de `tools/semaforos/semaforo-a4.pdf` (A4, escala 100%, a cores), uma por cor. Cada folha tem uma caixa preta de 21,5 cm com lâmpadas de 5,5 cm: a acesa a cores e as outras duas em cinzento-escuro. Para mudar o sinal, troca a folha. Para voltar a gerar o PDF, usa `python3 tools/semaforos/semaforos.py modelo`.

- Usa papel mate. O papel brilhante cria reflexos brancos sobre a lâmpada, a causa mais frequente de falhas na validação.
- Deixa a margem branca à volta da caixa visível e fixa a folha plana, de frente para a câmara.
- Ilumina a folha de forma uniforme. Luz quente ou fria é corrigida pela margem branca, mas uma sombra forte sobre a lâmpada reduz a leitura.
- Distância de leitura: a leitura é fiável quando a caixa ocupa pelo menos 15% do lado mais curto da imagem, entre 1,5 e 2 m com uma câmara de telemóvel típica. Mais longe, a leitura passa a ser ocasional e o Driver mostra no máximo o aviso genérico.

Com este modelo, o limite inicial de travagem `SMARTDRIVE_TRAFFIC_LIGHT_MIN_SIZE=0.12` corresponde a uma distância da ordem de 2 a 2,5 m. A calibração para a pista fica para a etapa que define o comportamento depois da identificação.

### Avaliação

`tools/semaforos/semaforos.py conjunto <pasta> --seed N` gera imagens sintéticas de papel fotografado com escala, rotação, perspetiva, luz fraca, quente e fria, sombra, reflexo, impressão desbotada, desfocagem, ruído e JPEG. Inclui controlos: STOP, objetos coloridos, semáforo apagado, duas lâmpadas acesas, cor na posição errada e cena vazia. `node tools/semaforos/avaliar.ts <pasta> --falhas` corre o mesmo código TypeScript do telemóvel e mostra a matriz de confusão, os resultados por tamanho e estilo e o motivo de cada rejeição.

No conjunto reservado (semente 2026, 180 semáforos e 60 controlos), não usado na afinação, o detetor acertou 99,4% dos semáforos com pelo menos 15% do fotograma (155/156) e 54% dos mais pequenos. Não houve vermelhos falsos e 59 de 60 controlos ficaram sem cor. O falso positivo foi um quadrado amarelo pequeno sobre um fundo preto. No Chrome do PC, a análise demorou 2,7 ms de mediana e 4,7 ms no percentil 95. Um vídeo sintético com o modelo vermelho, amarelo e verde, um STOP e uma cena vazia passou pela Camera e pelo Driver: as três cores, o STOP e a limpeza dos avisos apareceram no Driver em todas as voltas. O ensaio com as folhas impressas e o telemóvel montado no Thymio está pendente.

## Modelo H7 e validação

O ficheiro `frontend/public/models/h7-v1.tflite` tem 179 509 bytes e SHA-256 `cbfb65115ed0eb948b094b9df5ed14abc18e8b7d545966960c3d50b4fbf86785`. Usa uma rede quantizada para localizar placas e um classificador do pictograma dentro do mesmo ficheiro. O treino usou imagens da componente polaca da European Traffic Sign Collection e variações sintéticas do H7 e de placas semelhantes. As amostras DFG da Eslovénia foram usadas na avaliação e calibração. [Dados de treino](https://huggingface.co/datasets/dsilbermann/european_traffic_signs), [imagem H7](https://commons.wikimedia.org/wiki/File:Portugal_road_sign_H7.svg) e [conjunto DFG](https://vicos.si/resources/dfg/).

Na avaliação do modelo, antes de aplicar o tamanho mínimo ao aviso, o Chrome em PC confirmou 9 de 10 H7 portugueses e não deu avisos em 15 controlos, incluindo pessoas, marcas no pavimento e placas semelhantes. Os clipes foram produzidos a partir de fotografias distintas reservadas para avaliação, com variações de enquadramento e iluminação. A placa iluminada de noite foi o caso falhado. A análise demorou 12,3 ms de mediana e 15,3 ms no percentil 95. O ensaio da aplicação em dois telemóveis com a placa da pista está pendente. [Exemplos do H7 nas ruas](https://ansr.pt/sites/default/files/2026-11/propostarevisao-notatecnicaansr-lrv-final-12-03-2026.pdf#page=21) e [casos diurnos e noturnos](https://www.soltrafego.pt/content/passadeira-segura).
