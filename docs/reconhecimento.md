# Reconhecimento visual no Driver

A Camera usa o MediaPipe no telemóvel. O EfficientDet-Lite0 INT8 reconhece STOP e indica a presença de semáforos. O modelo H7 reconhece a placa azul de passagem para peões. O modelo `semaforo-v1.tflite` localiza o semáforo impresso pequeno e distingue as suas três cores. Durante o carregamento ou se o modelo falhar, a Camera usa o [detetor de semáforo em papel](#semáforo-impresso-em-papel). Pelo WebSocket seguem apenas os resultados da análise.

## Classes e limiar

- **STOP:** classe `stop sign`, com pontuação mínima inclusiva **0,40**.
- **Semáforo:** o modelo `semaforo-v1.tflite` tem as classes `red`, `yellow`, `green` e `ambiguous`, com pontuação mínima inclusiva **0,94**. Foi treinado para uma caixa escura impressa com três lâmpadas, na vertical ou na horizontal. Uma deteção ambígua, vários semáforos na zona de aproximação ou a classe `traffic light` do COCO com pontuação mínima **0,40** podem dar o aviso **Semáforo detetado**. O detetor de papel é uma alternativa que verifica a forma, a cor e a posição das lâmpadas.
- **Sinal azul de passadeira H7:** classe `pedestrian crossing sign` do modelo `h7-v1.tflite`, com pontuação mínima inclusiva **0,56**. Mostra **Sinal de passadeira detetado** quando a altura visível da deteção atinge **15% do lado mais curto da imagem**, em paisagem ou retrato. O A16a triangular e as riscas no chão ficam fora desta deteção. [Referência do H7](https://diariodarepublica.pt/dr/legislacao-consolidada/decreto-regulamentar/1998-169035729-183375576).

As etiquetas estão incluídas nos ficheiros TFLite. A pontuação do modelo pode variar com a luz, o tamanho do sinal na imagem e o ângulo da câmara.

O vídeo é analisado até cinco vezes por segundo para STOP e semáforo e até três para o H7. Duas análises positivas de fotogramas distintos confirmam a presença. Duas negativas limpam o aviso de presença. A cor é confirmada quando duas das últimas três análises do mesmo semáforo a leem. Uma leitura isolada de outra cor mantém a cor mostrada. Até três análises seguidas sem o semáforo (cerca de 0,6 s, por exemplo com a mão à frente da folha) mantêm a cor confirmada. À quarta falha, a cor é limpa. Uma deteção explicitamente ambígua, vários semáforos relevantes ou a troca de detetor reiniciam a confirmação da cor. O semáforo é considerado o mesmo enquanto o centro da caixa se desloca até metade do seu tamanho.

## Onde são feitas as chamadas

1. `frontend/src/pages/CameraMode.tsx` inicia `startTrafficDetection()` quando a captura tem `captureId`.
2. `frontend/src/services/trafficDetection.ts` carrega MediaPipe 0.10.21 do jsDelivr. O EfficientDet vem do Google Cloud Storage. Os modelos próprios são servidos pela aplicação em `/models/h7-v1.tflite` e `/models/semaforo-v1.tflite`.
3. Cada detetor analisa a captura com o seu intervalo e limiar. Os modelos próprios recebem uma imagem de 320 × 320 com as proporções do fotograma preservadas. A Camera converte a caixa do semáforo da entrada quadrada para o fotograma original. Se o H7 falhar, a Camera limpa a deteção de passadeira e indica a indisponibilidade. Se o modelo do semáforo falhar, a leitura pela forma e cor do papel continua disponível mesmo sem o EfficientDet.
4. `frontend/src/App.tsx` envia `traffic-detection`. O backend valida a mensagem em `backend/app/api/protocol.py` e publica o estado da sessão em `backend/app/session/manager.py`.
5. `trafficLight.ts` seleciona um semáforo e verifica a continuidade da deteção entre fotogramas. `frontend/src/components/AlertOverlay.tsx` apresenta os avisos no Driver.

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

## Modelo do semáforo pequeno e validação

O `semaforo-v1.tflite` tem 729 355 bytes e SHA-256 `14ae54589deac800fae45624bb8aded63ff6dd95297bc92610179a2e03224b58`. Combina um localizador quantizado em três escalas e um classificador que lê a caixa com margem em redor. O treino sintético teve duas rondas de localização, treino do classificador no recorte e novas afinações para caixas pequenas, luzes na posição errada e duas lâmpadas acesas com intensidades diferentes. [Código de treino](../tools/semaforos/treinar.py).

O Chrome confirmou a cor em 241/241 cenas quando a caixa ocupava entre 15% e 60% do lado mais curto do fotograma, em 97/100 entre 12% e 15%, e em 74/91 abaixo de 12%. O detetor de papel confirmou 200/241, 61/100 e 28/91 nas mesmas faixas. O modelo não confirmou nenhuma cor nos 168 controlos. A mediana do tempo de inferência no PC foi de 24,9 ms e o percentil 95 foi de 33,4 ms.

Estas medidas referem-se ao tamanho visível no vídeo. Validar a distância de leitura e a paragem antes da linha exige a impressão pequena definitiva, com o telemóvel na posição usada na pista.

## Semáforo impresso em papel

O ficheiro `tools/semaforos/semaforo-a4.pdf` é a referência de desenho para três folhas, uma por cor. A 100%, a caixa preta mede 21,5 cm e as lâmpadas medem 5,5 cm. Para uma impressão pequena, mantém as proporções da caixa, três lâmpadas bem separadas e margem clara visível. Para mudar o sinal, troca a folha. Para voltar a gerar o PDF de referência, usa `python3 tools/semaforos/semaforos.py modelo`.

- Usa papel mate. O papel brilhante cria reflexos brancos sobre a lâmpada, a causa mais frequente de falhas na validação.
- Deixa a margem branca à volta da caixa visível e fixa a folha plana, de frente para a câmara.
- Ilumina a folha de forma uniforme. Luz quente ou fria é corrigida pela margem branca, mas uma sombra forte sobre a lâmpada reduz a leitura.
- Uma caixa mais pequena ocupa menos píxeis à mesma distância. Usa como referência a proporção da caixa no vídeo e verifica-a com o enquadramento do telemóvel da pista.

O limite inicial de travagem `SMARTDRIVE_TRAFFIC_LIGHT_MIN_SIZE=0.12` corresponde a 12% do lado mais curto do fotograma. A distância em metros varia com o tamanho físico da impressão e o enquadramento da Camera.

### Avaliação

`tools/semaforos/semaforos.py conjunto <pasta> --seed N` gera imagens sintéticas de papel fotografado com escala, rotação, perspetiva, luz fraca, quente e fria, sombra, reflexo, impressão desbotada, desfocagem, ruído e JPEG. Inclui controlos: STOP, objetos coloridos, semáforo apagado, duas lâmpadas acesas, cor na posição errada e cena vazia. `node tools/semaforos/avaliar.ts <pasta> --falhas` corre o mesmo código TypeScript do telemóvel e mostra a matriz de confusão, os resultados por tamanho e estilo e o motivo de cada rejeição.

No conjunto reservado (semente 2026, 180 semáforos e 60 controlos), não usado na afinação, o detetor acertou 99,4% dos semáforos com pelo menos 15% do fotograma (155/156) e 54% dos mais pequenos. Não houve vermelhos falsos e 59 de 60 controlos ficaram sem cor. O falso positivo foi um quadrado amarelo pequeno sobre um fundo preto. No Chrome do PC, a análise demorou 2,7 ms de mediana e 4,7 ms no percentil 95. Um vídeo sintético com o modelo vermelho, amarelo e verde, um STOP e uma cena vazia passou pela Camera e pelo Driver: as três cores, o STOP e a limpeza dos avisos apareceram no Driver em todas as voltas. O ensaio com as folhas impressas e o telemóvel montado no Thymio está pendente.

## Modelo H7 e validação

O ficheiro `frontend/public/models/h7-v1.tflite` tem 179 509 bytes e SHA-256 `cbfb65115ed0eb948b094b9df5ed14abc18e8b7d545966960c3d50b4fbf86785`. Usa uma rede quantizada para localizar placas e um classificador do pictograma dentro do mesmo ficheiro. O treino usou imagens da componente polaca da European Traffic Sign Collection e variações sintéticas do H7 e de placas semelhantes. As amostras DFG da Eslovénia foram usadas na avaliação e calibração. [Dados de treino](https://huggingface.co/datasets/dsilbermann/european_traffic_signs), [imagem H7](https://commons.wikimedia.org/wiki/File:Portugal_road_sign_H7.svg) e [conjunto DFG](https://vicos.si/resources/dfg/).

Na avaliação do modelo, antes de aplicar o tamanho mínimo ao aviso, o Chrome em PC confirmou 9 de 10 H7 portugueses e não deu avisos em 15 controlos, incluindo pessoas, marcas no pavimento e placas semelhantes. Os clipes foram produzidos a partir de fotografias distintas reservadas para avaliação, com variações de enquadramento e iluminação. A placa iluminada de noite foi o caso falhado. A análise demorou 12,3 ms de mediana e 15,3 ms no percentil 95. O ensaio da aplicação em dois telemóveis com a placa da pista está pendente. [Exemplos do H7 nas ruas](https://ansr.pt/sites/default/files/2026-11/propostarevisao-notatecnicaansr-lrv-final-12-03-2026.pdf#page=21) e [casos diurnos e noturnos](https://www.soltrafego.pt/content/passadeira-segura).
