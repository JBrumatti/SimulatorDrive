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
| `arm` | Driver → servidor | `control: "tilt"` pede marcha por inclinação. Requer HTTPS e que o Thymio esteja disponível e desarmado. O pedido aceite devolve um novo `armId` no `status`, com `robot.phase: "arming"`. |
| `drive` | Driver → servidor | `armId`, `seq`, `throttle` e `steering`. Eixos em `[-1, 1]`. `seq` é inteiro crescente a partir de zero por autorização. Durante `arming`, ambos os eixos têm de ser zero. |
| `stop` | Driver → servidor | `reason` vale `operator` ou `input-unavailable`. O Driver inclui `inputCause` para diagnosticar perda de inclinação. Invalida a autorização e pede alvos a zero. |
| `camera-status` | Camera → servidor | `streaming` é booleano. Reporta o estado da captura local. |
| `stop-detection` | Camera → servidor | `captureId`, `active` e `score`. Reporta a deteção local confirmada de um sinal STOP. Apenas a Camera pode enviar este tipo. |
| `video-status` | Driver → servidor | `pairId` e `state` (`playing`, `stalled`, `blocked` ou `failed`). Alimenta o painel local com o estado observado no Driver. O servidor ignora relatórios de uma negociação anterior. |
| `motion-sample` | Driver → servidor | `seq` crescente e `rotationRate` com `alpha`, `beta` e `gamma` em graus por segundo. Telemetria disponível com o Driver sozinho. |
| `motion-ack` | Servidor → Driver | `seq` da amostra confirmada e `received` com o total aceite nessa ligação. |
| `status` | Servidor → ambos | `driverConnected`, `cameraConnected`, `cameraStreaming`, `pairId`, `captureId`, `stopAlert` e `robot` com `mode: "thymio"`, `left`, `right`, `stopReason`, `phase` e `detail`. Os alvos são inteiros assinados ou `null` quando não estão confirmados. Só o Driver autorizado recebe `armId`. |
| `error` | Servidor → cliente | `code` como `role-in-use`, `invalid-message` ou `forbidden-message`. Uma recusa recuperável de comando inclui `recoverable: true` e o nome do `command`. |

No teste do giroscópio, o Driver envia apenas amostras novas a até 10 Hz. Cada eixo é um número finito ou `null` e pelo menos um eixo tem valor numérico. A primeira amostra tem confirmação imediata. Depois, o servidor confirma a amostra mais recente no momento de cada atualização, com pelo menos um segundo entre confirmações. O servidor fecha com `1008` após `invalid-message` para um frame inválido ou `forbidden-message` para um tipo ou papel sem autorização.

Exemplo de comando:

```json
{"type":"drive","armId":"identificador-do-servidor","seq":42,"throttle":0.6,"steering":-0.2}
```

O backend rejeita valores fora da gama, comandos de papéis indevidos, autorizações expiradas e números de sequência repetidos ou antigos. O prazo de 300 ms começa quando a autorização é concedida e renova a cada comando válido recebido, usando o relógio monotónico do servidor. O browser envia o valor mais recente a 25 Hz, suspende envios sob acumulação de dados e limpa a autorização local ao parar ou perder a ligação. O Driver aguarda `robot.phase: "armed"` antes de enviar eixos diferentes de zero. Essa fase confirma que o Thymio aceitou armar com ambos os alvos a zero.

`throttle > 0` corresponde a avanço e `throttle < 0` a marcha atrás. `steering > 0` reduz a magnitude da roda direita em relação à esquerda. Com `delta = 20 × steering`, os valores iniciais são `base + delta` para a roda esquerda e `base - delta` para a direita. Se o maior exceder 200, o backend reduz os dois na mesma proporção até o maior ficar a 200. Depois multiplica ambos por `throttle` e arredonda para inteiros. `throttle: 0` pede `0 / 0` mantendo a autorização. Se a inclinação inverter o sentido sem que o Thymio tenha confirmado alvos a zero, o servidor envia `0 / 0` e aguarda a confirmação antes de considerar o comando mais recente. [Ensaio pelo dongle](ambiente.md#ensaio-físico-pelo-dongle).

## Sinalização WebRTC

### Deteção de sinais STOP

A Camera analisa localmente até cinco fotogramas por segundo com MediaPipe Tasks Vision 0.10.21 e EfficientDet-Lite0 INT8 versão 1. Confirma apenas a classe `stop sign` com pontuação de pelo menos 0,60 em dois fotogramas distintos consecutivos. Duas análises consecutivas sem deteção válida limpam o aviso. O modelo e o runtime são carregados de Google Cloud Storage e jsDelivr, respetivamente.

Ao iniciar a captura, o servidor fornece `captureId` em `status`. A Camera envia alterações confirmadas com esse identificador:

```json
{"type":"stop-detection","captureId":"captura-atual","active":true,"score":0.87}
{"type":"stop-detection","captureId":"captura-atual","active":false,"score":0}
```

`active` é booleano; `score` é finito, entre 0 e 1, e vale pelo menos 0,60 quando ativo e zero quando inativo. Um relatório de uma captura anterior ou inativa é ignorado. Tipos, papéis ou valores inválidos seguem a política de erros do WebSocket. Relatórios sem alteração do estado ativo não geram novas publicações.

O servidor inclui `stopAlert: {"label":"stop","score":0.87}` no `status` da sessão enquanto o aviso estiver ativo, e `null` quando estiver inativo. O Driver que entre mais tarde recebe o estado atual. Desligar a captura ou a Camera limpa o alerta e invalida o `captureId`. O frontend também limpa o aviso ao falhar o detetor ou ao sair da sessão. A deteção é informativa e não emite comandos de motor nem altera a autorização de marcha.

### Negociação do vídeo

A Camera cria a oferta e o Driver devolve a resposta. As duas pontas encaminham candidatos ICE pelo mesmo WebSocket. Usar `pairId` gerado pelo servidor para a negociação atual. Ao trocar participantes ou reiniciar a transmissão, fechar o peer anterior, descartar os seus candidatos pendentes e negociar com o novo identificador.

```json
{"type":"offer","pairId":"par-atual","sdp":"..."}
{"type":"answer","pairId":"par-atual","sdp":"..."}
{"type":"ice-candidate","pairId":"par-atual","candidate":{"candidate":"...","sdpMid":"0","sdpMLineIndex":0}}
```

O estado da Camera indica captura na origem. O Driver apresenta o estado de reprodução com base nos fotogramas recebidos. A autorização de marcha depende da entrada de inclinação e do estado do robô.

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
