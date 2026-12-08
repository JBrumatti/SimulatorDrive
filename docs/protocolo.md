# Protocolo da aplicação

O backend e o frontend definem as mensagens em `backend/app/api/protocol.py` e `frontend/src/services/protocol.ts`.

## Ligações

| Entrada | Finalidade |
| --- | --- |
| `GET /api/health` | Confirmar que o backend responde. `robotMode` mantém o valor `thymio` por compatibilidade. |
| `WS /api/ws/{sessionId}/{role}` | Emparelhar os dispositivos, trocar estado e sinalização e receber comandos. |

`sessionId` tem de 1 a 32 caracteres, com letras minúsculas, dígitos e hífen, começando por letra ou dígito. `role` é `driver` ou `camera`. O papel é atribuído ao aceitar a ligação. Uma segunda ligação com o mesmo papel na sessão recebe o erro `role-in-use` e fecha. Os papéis ficam disponíveis ao desligar.

O frontend usa a origem da página para chegar ao backend, com `ws://` em localhost e `wss://` no URL HTTPS do ngrok. [Guia de execução](ambiente.md).

## Comandos e estado

| Tipo | Sentido | Campos e efeito |
| --- | --- | --- |
| `arm` | Driver → servidor | `control: "pedals"` pede marcha por pedais com direção por inclinação lateral. O servidor também aceita `"tilt"` para compatibilidade com clientes anteriores. Requer HTTPS e que o Thymio esteja disponível e desarmado. O pedido aceite devolve um novo `armId` no `status`, com `robot.phase: "arming"`. |
| `drive` | Driver → servidor | `armId`, `seq`, `throttle` e `steering`. Eixos em `[-1, 1]`. `seq` é inteiro crescente a partir de zero por autorização. Durante `arming`, ambos os eixos têm de ser zero. |
| `stop` | Driver → servidor | `reason` vale `operator` ou `input-unavailable`. O Driver inclui `inputCause` (`orientation-changed`, `reading-expired`, `page-hidden` ou `focus-lost`) para diagnosticar a perda da entrada. Invalida a autorização e pede alvos a zero. |
| `turn-signal` | Driver → servidor | `side: "off"`, `"left"`, `"right"` ou `"both"`; requer HTTPS e robô disponível. Não arma marcha nem renova o prazo dos motores. |
| `horn` | Driver → servidor | `active` booleano e `sound` opcional (`music` por omissão, ou `horn`); requer HTTPS, Driver e robô disponível. Pede a música P0.wav do microSD, a buzina gerada pelo Thymio ou a paragem do áudio, sem armar ou renovar motores. |
| `high-beam` | Driver → servidor | `active` booleano. Pede para acender ou apagar o flash do telemóvel da Camera (máximos). Não depende do robô nem de HTTPS. |
| `high-beam-status` | Camera → servidor | `state` é `on`, `off`, `unsupported` ou `failed`: estado real do flash da Camera. |
| `camera-status` | Camera → servidor | `streaming` é booleano. Reporta o estado da captura local. |
| `stop-detection` | Camera → servidor | `captureId`, `active` e `score`. Reporta a deteção local confirmada de um sinal STOP. Apenas a Camera pode enviar este tipo. |
| `traffic-detection` | Camera → servidor | `captureId`, `seq`, `stop`, `trafficLight` e `crossing`. Estado confirmado de STOP, semáforo e sinal azul de passadeira H7, com renovação periódica. |
| `video-status` | Driver → servidor | `pairId` e `state` (`playing`, `stalled`, `blocked` ou `failed`). Alimenta o painel local com o estado observado no Driver. O servidor ignora relatórios de uma negociação anterior. |
| `motion-sample` | Driver → servidor | `seq` crescente e `rotationRate` com `alpha`, `beta` e `gamma` em graus por segundo. Telemetria disponível com o Driver sozinho. |
| `motion-ack` | Servidor → Driver | `seq` da amostra confirmada e `received` com o total aceite nessa ligação. |
| `status` | Servidor → ambos | `driverConnected`, `cameraConnected`, `cameraStreaming`, `pairId`, `captureId`, `stopAlert`, `trafficLightAlert`, `trafficLightBlocked`, `crossingAlert`, `highBeam` (`requested` e `state`) e `robot` com `mode: "thymio"`, `left`, `right`, `stopReason`, `phase` e `detail`. Os alvos são inteiros assinados ou `null` quando não estão confirmados. Só o Driver autorizado recebe `armId`. |
| `error` | Servidor → cliente | `code` como `role-in-use`, `invalid-message` ou `forbidden-message`. Uma recusa recuperável de comando inclui `recoverable: true` e o nome do `command`. |

No teste do giroscópio, o Driver envia apenas amostras novas a até 10 Hz. Cada eixo é um número finito ou `null` e pelo menos um eixo tem valor numérico. A primeira amostra tem confirmação imediata. Depois, o servidor confirma a amostra mais recente no momento de cada atualização, com pelo menos um segundo entre confirmações. O servidor fecha com `1008` após `invalid-message` para um frame inválido ou `forbidden-message` para um tipo ou papel sem autorização.

Exemplo de comando:

```json
{"type":"drive","armId":"identificador-do-servidor","seq":42,"throttle":0.6,"steering":-0.2}
```

O backend rejeita valores fora da gama, comandos de papéis indevidos, autorizações expiradas e números de sequência repetidos ou antigos. O prazo de 300 ms começa quando a autorização é concedida e renova a cada comando válido recebido, usando o relógio monotónico do servidor. O browser envia o valor mais recente a 25 Hz, suspende envios sob acumulação de dados e limpa a autorização local ao parar ou perder a ligação. O Driver aguarda `robot.phase: "armed"` antes de enviar eixos diferentes de zero. Essa fase confirma que o Thymio aceitou armar com ambos os alvos a zero. Se o Thymio não confirmar a autorização em 180 ms, o robô volta a `idle` com `stopReason: "arm-unconfirmed"`, sem recarregar o programa. O Driver mostra "Autorização sem confirmação. Tenta novamente." e o próximo gesto pede uma autorização nova.

`throttle > 0` corresponde a avanço e `throttle < 0` a marcha atrás.
A direção positiva pede curva à direita: a roda esquerda (exterior) mantém
`throttle × min(base, MAX_WHEEL_TARGET)` e a direita (interior) multiplica esse
valor por `1 - steering`. Para a esquerda, aplica-se a redução à roda esquerda.
A direção é limitada a `[-1, 1]`; no extremo, a roda interior pára, sem inversão.
Por exemplo, base 150 e `throttle: 1` dão 150/150 ao centro, 150/75 com meia
direção direita e 150/0 com direção máxima direita. O comando zero pede 0/0.
A proteção do backend continua a exigir confirmação de zero antes de inverter
o sinal das rodas. Os limites Python e Aseba atualmente observados são 500;
a alteração do volante não os aumenta.

## Pedais progressivos no Driver

A orientação longitudinal não produz `throttle`; a inclinação lateral fornece
apenas `steering`. O frontend calcula uma rampa pelo tempo monotónico decorrido:
acelerar de 0 a 1 em 3000 ms, largar reduz de 1 a 0 em 2000 ms e travar reduz
de 1 a 0 em 500 ms. O acelerador pede avanço e **Travão / Ré** pede marcha atrás
se um novo gesto começar com a rampa e os últimos alvos confirmados a zero.

Não há seletor Frente/Ré. Um gesto que comece durante movimento no sentido
oposto apenas trava, mesmo que seja mantido depois de atingir zero. Para
inverter, é preciso largar e voltar a premir com zero confirmado. Isto aplica-se
tanto ao travão para recuar como ao acelerador para voltar ao avanço. Ambos
os pedais premidos apenas travam; é preciso libertar ambos antes de retomar.
Voltar a premir o pedal do mesmo sentido durante a desaceleração pode retomar
a aceleração nesse sentido.

Não há botão de armar: qualquer dos pedais inicia o pedido `arm`, com leituras de direção
válidas e alvos zero confirmados. O arranque é permitido com qualquer ângulo lateral válido, sem validação de centro. Entrar na sessão ou ativar a direção não
pede marcha nem causa movimento. Durante a autorização só são enviados eixos
zero, mesmo que o telemóvel esteja inclinado; a direção atual é aplicada após confirmação. Só o gesto original, ainda premido sem o outro pedal, pode iniciar a
rampa após confirmação. Libertar, cancelar, travar com o segundo pedal ou usar
uma paragem automática cancela essa intenção; outros toques durante a espera não ficam guardados.

Libertação fora do pedal, cancelamento de toque e perda de captura limpam a
pressão correspondente. Espaço e Enter permitem manter o pedal focado premido.
Paragem por obstáculo ou semáforo vermelho, perda de foco, mudança de orientação, expiração das leituras, página
oculta e perda de ligação limpam a rampa e as pressões. A paragem continua a
usar o caminho existente de confirmação, sem aguardar desaceleração normal.

O estado atual confirma alvos de motor, não velocidade física medida. Um alvo
zero confirmado não constitui medição de imobilização; os ensaios de inércia
no Thymio continuam necessários.

## Sinalização WebRTC

### Deteção de sinais de trânsito

A Camera usa MediaPipe 0.10.21. O EfficientDet-Lite0 INT8 analisa STOP e semáforos até cinco vezes por segundo com limiar de 0,40. O modelo H7 analisa a placa azul até três vezes por segundo com limiar de 0,56. Cada aviso de presença exige dois fotogramas distintos positivos e desaparece após duas análises negativas. A cor exige duas leituras iguais nas últimas três análises do mesmo semáforo e tolera até três análises sem deteção. [Reconhecimento visual](reconhecimento.md).

O relatório usa o `captureId` da captura ativa e uma sequência inteira crescente:

```json
{"type":"traffic-detection","captureId":"captura-atual","seq":7,"stop":{"active":true,"score":0.43},"trafficLight":{"score":0.51,"color":"red","box":{"x":0.46,"y":0.20,"width":0.08,"height":0.24},"size":0.24,"trackId":1},"crossing":{"sign":true,"stripes":false}}
{"type":"traffic-detection","captureId":"captura-atual","seq":8,"stop":{"active":false,"score":0},"trafficLight":null,"crossing":{"sign":false,"stripes":false}}
```

`stop.active` é booleano. A pontuação STOP vale zero quando inativo e um número finito entre 0,40 e 1 quando ativo. `trafficLight` é `null` quando não há deteção e contém `score` entre 0,40 e 1 quando há presença. Uma observação com cor acrescenta `color` (`red`, `yellow` ou `green`), a caixa visível `box` normalizada pelo fotograma, `size` com o lado maior da caixa dividido pelo lado menor do fotograma e limitado a 1, e `trackId` com o identificador inteiro positivo do semáforo naquela captura. `crossing.sign` é booleano e indica a deteção da placa H7. `crossing.stripes` é reservado e o servidor publica-o como `false`.

Só a Camera pode enviar relatórios. Captura antiga/inativa e sequência repetida são ignoradas. Os relatórios renovam-se pelo menos a cada 500 ms enquanto há fotogramas. Dois segundos sem atualização, paragem da captura ou saída da Camera limpam o estado. O relatório antigo `stop-detection` também aceita STOP a partir de 0,40 para compatibilidade.

O `status` inclui `stopAlert: {"label":"stop","score":0.43}`, `trafficLightAlert: {"score":0.51,"color":"red"}` e `crossingAlert: {"sign":true,"stripes":false}` enquanto os respetivos avisos estão ativos. A propriedade `color` é omitida no aviso de presença. Cada campo fica a `null` quando inativo. O booleano `trafficLightBlocked` indica se o backend bloqueia o avanço da sessão. O motivo de paragem por semáforo é `robot.stopReason: "red-light"`. O avanço fica bloqueado até à confirmação de verde no mesmo semáforo, inclusive quando a Camera deixa de publicar. A entrada tardia do Driver recebe o estado atual. Os cartões aparecem em sobreposição no canto superior esquerdo sem alterar o tamanho do vídeo nem os controlos. [Paragem no vermelho](reconhecimento.md#paragem-no-vermelho).

### Negociação do vídeo

A Camera cria a oferta e o Driver devolve a resposta. As duas pontas encaminham candidatos ICE pelo mesmo WebSocket. Usar `pairId` gerado pelo servidor para a negociação atual. Ao trocar participantes ou reiniciar a transmissão, fechar o peer anterior, descartar os seus candidatos pendentes e negociar com o novo identificador.

```json
{"type":"offer","pairId":"par-atual","sdp":"..."}
{"type":"answer","pairId":"par-atual","sdp":"..."}
{"type":"ice-candidate","pairId":"par-atual","candidate":{"candidate":"...","sdpMid":"0","sdpMLineIndex":0}}
```

O estado da Camera indica captura na origem. O Driver apresenta o estado de reprodução com base nos fotogramas recebidos. A autorização de marcha depende da entrada de direção, do estado dos pedais e do estado do robô.

## Painel local

O navegador abre `WS /api/monitor/ws` na mesma origem do painel, em `127.0.0.1:8766` por defeito. O servidor valida a origem local usando a porta do socket. A ligação usa a mesma instância do gestor de sessões e do controlador Thymio que serve a aplicação dos telemóveis.

| Mensagem | Sentido | Campos e efeito |
| --- | --- | --- |
| `snapshot` | Servidor → painel | Primeira mensagem da ligação. Inclui `updatedAt`, `robotMode`, `robot`, `sessions` e `log`. As sessões incluem `captureId` enquanto a captura estiver ativa. |
| `delta` | Servidor → painel | Inclui `updatedAt` e as áreas alteradas. `sessions` contém `upsert` e `remove` por ID. `robot` contém o novo estado do Thymio quando muda. |
| `delta.log` | Servidor → painel | `kind: "append"` envia `lines`, `drop`, `modifiedAt` e `limited` quando é possível avançar na janela. `kind: "replace"` envia a nova janela em `value`, por exemplo após truncagem ou rotação. |
| `preview-open` / `preview-close` | Painel → servidor | Ambos usam `requestId`. Ao abrir, o painel envia também `sessionId`. |
| `preview-status` | Servidor → painel | Indica `ready`, `camera-unavailable`, `busy`, `closed` ou `failed`, associado ao `requestId`. Quando existe um par, inclui `previewId`. |
| `preview-start` / `preview-stop` | Servidor → Camera | Pedem a abertura ou o fecho do peer adicional pelo WebSocket da Camera, identificado por `previewId`. |
| `preview-offer` / `preview-answer` | Camera → painel / painel → Camera | Trocam SDP da pré-visualização através do servidor. Usam `previewId` e `sdp`. |
| `preview-ice-candidate` | Camera ↔ painel | Encaminha `candidate` para o outro lado da vista identificada por `previewId`. |
| `preview-failed` | Camera → servidor | Reporta que o peer adicional falhou. O servidor liberta o `previewId` e avisa o painel. |

A janela do log contém até 30 linhas e distingue `ready`, `missing` e `unreadable`. Um `snapshot` substitui a cópia do navegador depois de qualquer reconexão. O servidor agrupa a telemetria de alterações rápidas e conserva a ordem da sinalização.

A sinalização da pré-visualização fica vinculada à Camera e ao socket local que pediu a vista. A Camera usa a captura ativa para enviar o fluxo diretamente ao PC. Existe um peer adicional por Camera e uma vista por ligação ao painel. Fechar uma vista liberta apenas o seu peer. O emparelhamento do Driver continua a usar `pairId`.

## Amostras para visão previstas

A proposta prevê um token temporário entregue em `camera-token` e o envio de JPEGs por `POST /api/sessions/{sessionId}/frames`. O pedido usa `Authorization: Bearer <token>`, `Content-Type: image/jpeg` e o JPEG no corpo. A proposta limita cada imagem a 256 KiB e mantém até um envio em curso por Camera. Ao aceitar a amostra, o servidor devolve `202 Accepted` e disponibiliza o fotograma mais recente para análise. Os alertas previstos usam `traffic-alert` com `label` e `score` de 0 a 1. [Plano de alertas](plano.md#5-alertas-de-trânsito).


## Direção linear e validade das leituras

O comando é `clamp(ângulo / 70, -1, 1)`: 0° pede direção zero, 35° pede 0,5 e
70° pede 1, de forma simétrica para a esquerda. Não há zona morta de 5° nem
estado de validação/recentragem. O arranque inicial e a retoma após paragem não
dependem do ângulo do volante. Os dois eixos continuam a zero durante a confirmação
de autorização; depois são aplicadas a direção atual e a rampa do gesto mantido.
A mistura de rodas e o raio mínimo da curva não mudaram.

As amostras são válidas por 750 ms. Uma pausa curta não provoca o aviso anterior;
uma perda prolongada continua a pedir `input-unavailable`, causa `reading-expired`,
sem mostrar a mensagem vermelha de leituras interrompidas. As outras causas de
perda de entrada e os watchdogs continuam ativos. A ausência de mensagens novas
não é tratada como amostra nova; não se renovam artificialmente timestamps.

## Proximidade no Driver

O Aseba emite `sd_sensors` aproximadamente a 5 Hz: dois inteiros do canal,
sequência cíclica de 0 a 32767 e sete valores `prox.horizontal`. O backend valida
nó, canal, tamanho, valores e ordem, sem usar estas mensagens como confirmação
dos motores. O evento `sd_ack` mantém o seu formato.

O WebSocket envia apenas ao Driver:

```json
{"type":"sensors","raw":[0,1350,2650,3950,5000,0,1000],"percent":[0,27,53,79,100,0,20],"reference":5000,"ageMs":0,"staleAfterMs":1000}
```

Ordem: frente esquerda, frente intermédia esquerda, frente centro, frente
intermédia direita, frente direita, trás esquerda e trás direita. `percent` é a
intensidade normalizada e limitada a 100%, não uma medida de distância. Sem
amostra, `raw`, `percent` e `ageMs` são `null`. `reference` é configurável por
`SMARTDRIVE_PROXIMITY_REFERENCE` (1–32767).

Cada fila conserva apenas a última telemetria pendente, preservando mensagens de
estado, erro e sinalização. A idade inclui o tempo da amostra no backend e na
fila; o frontend acrescenta o tempo desde a receção. Após 1000 ms os sensores
ficam cinzentos, incluindo amostras antigas recebidas numa entrada tardia.
Esta mensagem é independente de `status`; recebê-la no frontend não muda a
autorização de marcha. Clientes não podem publicar sensores. Desligar a sessão
limpa a leitura local.

### Paragem por obstáculo ao máximo

O controlador avalia amostras válidas recentes (até 1000 ms) e comandos de motor.
Se qualquer sensor ultrapassar estritamente 50% e uma roda tiver alvo máximo
configurado confirmado, pendente ou em transmissão, cancela o comando pendente,
invalida `armId` e pede `sd_stop`. Isto inclui curvas e marcha atrás. Exatamente
50% e alvos abaixo do máximo não disparam esta regra. Um obstáculo já presente
também impede aplicar um novo comando máximo.

O `status.robot` publica `stopReason: "obstacle-detected"`, primeiro com fase
`stopping` e, após confirmação de zero, `idle`. O Driver limpa a rampa ao perder
o `armId` e mostra «Obstáculo detetado!!!! Paragem automática», mesmo em ecrã
inteiro. O motivo mantém-se até ao próximo arranque, que requer novo gesto num
pedal e confirmação neutra. Uma confirmação de marcha atrasada não reativa os
alvos. O desenho continua a preencher terços, sem título ou percentagens visíveis.

## Piscas

Os botões **← / →** abaixo do desenho alternam cada lado independentemente: `off`, `left`, `right`, `both`. Ligar o segundo ativa ambos; desligar um mantém o outro. O botão STOP foi retirado do Driver; o comando de protocolo `stop` continua disponível para paragens por perda de entrada e clientes anteriores.
Só o Driver pode enviar `{"type":"turn-signal","side":"left"}`. O controlador
aceita com o robô em `idle`, `arming` ou `armed` e rejeita pedidos de outra sessão
quando existe um proprietário da marcha ou dos piscas. Uma nova autorização de
marcha pode cancelar piscas de uma sessão parada anterior. Recusas recuperáveis
mostram uma mensagem no Driver sem interromper a sessão.

`status.robot.turnSignalRequested` contém o lado pedido e `turnSignal` o lado
confirmado (`off`, `left`, `right`, `both`). O frontend mantém os botões selecionados pelo
pedido e só anima os botões após confirmação, em âmbar. O desenho dos sensores
e o corpo não têm animação de piscas; o preenchimento depende apenas das leituras.
Campos ausentes num servidor
antigo desativam os botões. A receção deste estado não altera `armId` ou a rampa.

| Lado | Sensores físicos associados (`prox.horizontal`) | LEDs de `leds.prox.h` (índices desde zero) |
| --- | --- | --- |
| Esquerdo | 0, 1, 5 | 0, 1, 6 |
| Direito | 3, 4, 6 | 4, 5, 7 |
| Ambos | Todos os sete, incluindo centro | Todos os oito e LEDs adicionais |

Há oito LEDs para sete sensores porque o central tem dois; estes só entram no
modo de ambos os piscas. Nos modos de um lado, o Aseba controla os três LEDs
selecionados a intensidade 32/0, alternando
a cada 500 ms. Os outros mantêm uma indicação proporcional à proximidade
(`raw / 160`, limitada a 32), assim como todos após desligar o pisca. A função
assume o controlo visual dos LEDs, preservando as leituras dos sensores.
[Interface LED oficial](https://mobsya.github.io/aseba/thymio-api.html#the-leds-of-proximity-sensors).

Com `both` (código 3), piscam todos os LEDs horizontais, os dois indicadores de
proximidade inferiores, o círculo superior, os RGB superiores e inferiores,
botões, RC, temperatura e som. RGB piscam a branco e os restantes mantêm as suas
cores físicas. No ecrã piscam apenas os dois botões. Ao sair de `both`,
desligam-se as luzes adicionais e volta a indicação de proximidade nos LEDs
horizontais; expiração e paragem fazem a mesma limpeza. LEDs de bateria,
carregamento e cartão SD não são controláveis pela API e ficam fora deste modo.

`sd_signal` e `sd_signal_ack` têm quatro inteiros: canal alto, canal baixo,
sequência cíclica 0–32767 e lado (0/1/2/3). O backend renova o pedido a cada 250 ms,
com sequência nova; o robô ignora sequências antigas e mantém o ritmo local sem
reiniciar a cada renovação. O ACK tem listener próprio e não confirma motores.
O envio aguarda o TDM por até 30 ms, sem esperar pelo ACK físico antes dos motores.
Os botões deixam de piscar se faltar confirmação durante mais de um segundo.

As setas são o mesmo caminho SVG, espelhado, com as mesmas dimensões e espessura.
A cor visual dos botões está em `--turn-signal-color`, no grupo
`.turn-signal-controls` em `frontend/src/styles.css` (inicialmente `#ffbf00`).
Isto altera o ecrã; os LEDs vermelhos dos sensores físicos não são RGB.

O comando interno de paragem, a paragem automática, a saída do Driver, o encerramento e a perda de ligação
cancelam o pedido. O Aseba também cancela no `disarm` e deixa de piscar após
1 s sem renovação. ACKs de pedidos cancelados não reativam o estado no backend.
Nada nesta mensagem renova `ticks`, o watchdog dos motores ou a autorização.

## Máximos

O Driver envia `{"type":"high-beam","active":true|false}`. O servidor guarda o
pedido na sessão e publica-o em `status.highBeam.requested`. A Camera aplica-o à
faixa de vídeo com `applyConstraints({advanced: [{torch}]})` e responde com
`high-beam-status`. Esse valor aparece em `status.highBeam.state`.

- Só há tentativa se `getCapabilities().torch` existir. Sem essa capacidade, o
  estado é `unsupported` e o Driver mostra "Flash indisponível no telemóvel da
  Camera". Se a restrição falhar ou não ficar aplicada, o estado é `failed`.
- A Camera confirma o estado a cada 2 s e volta a aplicar o pedido se o flash não
  coincidir. Alguns Android apagam-no quando a câmara se reconfigura.
- O Driver só realça o botão com `state: on`.
- A saída do Driver apaga o pedido. Quando a Camera para a captura ou sai, o
  estado fica `off` e o pedido mantém-se. Ao reativar a câmara, o flash volta a
  acender. Sem captura ativa, os relatórios atrasados contam como `off`.
- Os máximos não tocam no robô, no `armId` nem no watchdog.

## Buzina e música

`{"type":"horn","active":true,"sound":"horn"}` pede a buzina: o firmware toca
dois toques com `sound.freq(440, 15)` e `sound.freq(440, 21)`, sobre uma onda
quadrada definida com `sound.wave` no arranque. Não precisa de cartão. O
`timer0` controla os toques e confirma o fim ao fim de 0,76 s; `sound.finished`
só conta para a música. Cada pedido com `sound: "horn"` usa uma sequência nova,
por isso um toque durante o som recomeça-o.

`{"type":"horn","active":true}` (ou `"sound":"music"`) pede `sound.play(0)` no
Thymio, que lê `P0.wav` na raiz do cartão; `false` para qualquer som
(`sound.play(-1)`; um toque da buzina já iniciado termina sozinho em até 0,35 s). Há um só canal: um pedido novo
substitui o anterior, e a música interrompida não retoma. Durante 200 ms após um
pedido, o firmware ignora `sound.finished`, que pode vir do som interrompido. O cartão deve estar em
FAT32 e o WAV deve ser mono, PCM unsigned de 8 bits a 8000 Hz. O original MP3
permanece no computador. O backend não envia nem copia áudio por TDM.

`robot.hornRequested` e `hornActive` são booleanos: pedido e reprodução
confirmada pelo comando. `hornError` vale `null`, `sd-missing` (cartão ausente)
ou `unconfirmed` (sem confirmação durante mais de 1 s). `hornSound` vale `music`,
`horn` ou `null` e indica o som pedido; o erro `sd-missing` só ocorre na música.
Sem `hornSound`, o Driver desativa o botão da buzina. Servidores antigos sem
estes campos mantêm o botão desativado. Só Driver pode comandar; outra sessão
não pode controlar áudio pertencente a uma sessão em uso.

`sd_horn` tem canal alto/baixo, sequência e `active` (0 parar, 1 música, 2 buzina). `sd_horn_ack` inclui
os mesmos canal/seq, estado 0/1 e erro 0/1 (sem erro/sem cartão). ACK separado
das confirmações dos motores. O envio TDM tem limite de 30 ms (o mesmo dos piscas); um envio que exceda o limite é registado e repetido no ciclo seguinte, sem cortar a ligação ao Thymio, e não espera pelo
ACK físico no caminho dos motores. O pedido renova a validade a cada 250 ms,
mantendo **a mesma sequência**, para não reiniciar a música. O fim natural
(`sound.finished`) confirma estado zero; não existe repetição automática.

O temporizador local para o áudio após 1 s sem renovação. Paragem automática,
saída do Driver, encerramento e perda de ligação limpam o pedido. Sequências
antigas/duplicadas não reiniciam áudio cancelado. A buzina não muda `armId`,
eixos, alvos, sensores ou o watchdog dos motores.

O firmware verifica `sd.present`; o ACK confirma o comando e não prova que
P0.wav existe ou é descodificável. O ensaio físico com o cartão continua
necessário. [Preparação e conversão](../robot/sdcard/README.md).
