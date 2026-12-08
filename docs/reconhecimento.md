# Reconhecimento visual no Driver

A Camera usa o MediaPipe no telemóvel com dois modelos. O EfficientDet-Lite0 INT8 reconhece STOP e semáforos. O modelo H7 reconhece a placa azul de passagem para peões. Pelo WebSocket seguem apenas os resultados da análise.

## Classes e limiar

- **STOP:** classe `stop sign`, com pontuação mínima inclusiva **0,40**.
- **Semáforo:** classe `traffic light`, com pontuação mínima inclusiva **0,40**. A Camera analisa os píxeis luminosos e saturados no recorte. Em semáforos de três luzes verticais, procura vermelho em cima, amarelo ao centro e verde em baixo. Em semáforos horizontais, usa a mesma ordem da esquerda para a direita. Com cor indeterminada, o Driver mostra **Semáforo detetado**.
- **Sinal azul de passadeira H7:** classe `pedestrian crossing sign` do modelo `h7-v1.tflite`, com pontuação mínima inclusiva **0,56**. Mostra **Sinal de passadeira detetado** quando a altura visível da deteção atinge **15% do lado mais curto da imagem**, em paisagem ou retrato. O A16a triangular e as riscas no chão ficam fora desta deteção. [Referência do H7](https://diariodarepublica.pt/dr/legislacao-consolidada/decreto-regulamentar/1998-169035729-183375576).

As etiquetas estão incluídas nos ficheiros TFLite. A pontuação do modelo pode variar com a luz, o tamanho do sinal na imagem e o ângulo da câmara.

O vídeo é analisado até cinco vezes por segundo para STOP e semáforo e até três para o H7. Duas análises positivas de fotogramas distintos confirmam cada classe. Duas negativas limpam o aviso de presença. A indicação de cor exige duas análises da mesma cor no mesmo semáforo e recua de imediato para o aviso de presença se essa leitura deixar de se confirmar.

## Onde são feitas as chamadas

1. `frontend/src/pages/CameraMode.tsx` inicia `startTrafficDetection()` quando a captura tem `captureId`.
2. `frontend/src/services/trafficDetection.ts` carrega MediaPipe 0.10.21 do jsDelivr. O modelo de STOP e semáforo vem do Google Cloud Storage. O modelo H7 é incluído na compilação e servido pela própria aplicação em `/models/h7-v1.tflite`.
3. Cada detetor analisa a captura com o seu intervalo e limiar. O H7 recebe uma imagem de 320 × 320 com as proporções do fotograma preservadas. Se o modelo H7 falhar, a Camera limpa a deteção de passadeira e mostra que está indisponível. STOP e semáforo continuam a ser analisados pelo modelo padrão.
4. `frontend/src/App.tsx` envia `traffic-detection`. O backend valida a mensagem em `backend/app/api/protocol.py` e publica o estado da sessão em `backend/app/session/manager.py`.
5. `frontend/src/components/AlertOverlay.tsx` apresenta os avisos no Driver. `trafficLight.ts` seleciona um semáforo, classifica o recorte e verifica a continuidade da deteção entre fotogramas.

Os modelos são carregados uma vez por ativação. O carregamento inicial do runtime e do modelo padrão requer acesso à Internet.

## Paragem no vermelho

O backend considera os semáforos cujo centro da caixa está entre 25% e 75% da largura e nos 75% superiores do fotograma. A Camera dá prioridade a uma deteção nessa zona. Se houver várias candidatas na zona, publica o aviso de presença. Para a travagem, o maior lado visível da caixa, em píxeis, tem de ocupar pelo menos `SMARTDRIVE_TRAFFIC_LIGHT_MIN_SIZE` do lado mais curto do fotograma. O valor inicial é `0.12` (12%).

O vermelho confirmado nessa zona bloqueia o avanço da sessão. Se houver avanço pedido, em envio ou confirmado, o controlador revoga a autorização de marcha e envia `sd_stop` pelo TDM. O Driver e o painel mostram o motivo e o estado da confirmação. A partir de zero confirmado, um novo gesto no **Travão / Ré** permite recuar. O amarelo e a perda da leitura mantêm um bloqueio já ativo. O verde liberta o avanço quando a Camera confirma a mesma deteção ou volta a encontrá-la com uma caixa muito sobreposta à última posição conhecida. O Driver volta a premir o acelerador para retomar.

Na primeira utilização, monta a Camera para a frente e usa um semáforo de três luzes a comandar cada aproximação. Começa com as rodas levantadas e confirma a sequência de avisos e a paragem. Na pista fechada, a baixa velocidade, observa a posição do robô em relação à linha. Se o vermelho só bloquear demasiado perto, reduz `SMARTDRIVE_TRAFFIC_LIGHT_MIN_SIZE` no `.env` e reinicia o backend. Aumenta-o se a paragem ocorrer demasiado cedo. O ângulo da câmara, o tamanho do semáforo, a luz e a velocidade afetam a distância efetiva. Mede-a na pista com a configuração usada. [Guia de ensaio pelo dongle](ambiente.md#ensaio-físico-pelo-dongle).

### Validação com imagens reais

No Chrome, com o EfficientDet original e confiança mínima de 0,40, foram avaliadas 32 fotografias anotadas da S2TLD e versões recortadas das mesmas cenas para simular uma aproximação. Estas versões mantêm os píxeis da fotografia e aumentam a escala do semáforo. A localização correta exige uma sobreposição de pelo menos 50% entre a deteção e a caixa anotada. [Conjunto S2TLD](https://github.com/Thinklab-SJTU/S2TLD).

| Cor esperada | Fotografias em aproximação | Semáforo localizado | Cor correta no aviso |
| --- | ---: | ---: | ---: |
| Vermelho | 12 | 5 | 0 |
| Amarelo | 8 | 4 | 4 |
| Verde | 12 | 0 | 0 |

Os cinco vermelhos localizados produziram um aviso de presença e ficaram sem cor confirmada. Em vários deles, o brilho alaranjado da luz vermelha ficou fora da faixa usada pelo classificador. O verde falhou sobretudo na localização. A leitura acertou 11 dos 12 verdes quando recebeu diretamente o recorte anotado das aproximações. Em 12 controlos com zonas de rua sem semáforos anotados, houve zero avisos. A inferência do modelo no Chrome em PC demorou cerca de 112 ms de mediana e 126 ms no percentil 95.

Com o vídeo a correr entre Camera e Driver na aplicação, o vermelho reproduzido gerou só um aviso genérico, sem bloquear o avanço. O amarelo apareceu com a cor e o verde reproduzido ficou sem aviso. Estes resultados deixam a paragem automática por semáforo por validar para utilização na pista.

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
INFO: Camera: sessao=pista captura=... seq=24 detecoes=nenhuma motivo=atualizacao.
```

## Executar

Para a demonstração Python independente, basta `python3 camera.py`. Usa as mesmas classes e limiar 0,40, com confirmação em dois fotogramas; não faz classificação de cor nem de passadeira. [Opções da demonstração](demo-efficientdet.md).

Para a aplicação, compilar com `npm --prefix frontend run build`, reiniciar o backend e recarregar Camera e Driver.

## Modelo H7 e validação

O ficheiro `frontend/public/models/h7-v1.tflite` tem 179 509 bytes e SHA-256 `cbfb65115ed0eb948b094b9df5ed14abc18e8b7d545966960c3d50b4fbf86785`. Usa uma rede quantizada para localizar placas e um classificador do pictograma dentro do mesmo ficheiro. O treino usou imagens da componente polaca da European Traffic Sign Collection e variações sintéticas do H7 e de placas semelhantes. As amostras DFG da Eslovénia foram usadas na avaliação e calibração. [Dados de treino](https://huggingface.co/datasets/dsilbermann/european_traffic_signs), [imagem H7](https://commons.wikimedia.org/wiki/File:Portugal_road_sign_H7.svg) e [conjunto DFG](https://vicos.si/resources/dfg/).

Na avaliação do modelo, antes de aplicar o tamanho mínimo ao aviso, o Chrome em PC confirmou 9 de 10 H7 portugueses e não deu avisos em 15 controlos, incluindo pessoas, marcas no pavimento e placas semelhantes. Os clipes foram produzidos a partir de fotografias distintas reservadas para avaliação, com variações de enquadramento e iluminação. A placa iluminada de noite foi o caso falhado. A análise demorou 12,3 ms de mediana e 15,3 ms no percentil 95. O ensaio da aplicação em dois telemóveis com a placa da pista está pendente. [Exemplos do H7 nas ruas](https://ansr.pt/sites/default/files/2026-11/propostarevisao-notatecnicaansr-lrv-final-12-03-2026.pdf#page=21) e [casos diurnos e noturnos](https://www.soltrafego.pt/content/passadeira-segura).
