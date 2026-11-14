# Protocolo inicial

Este contrato orienta a implementação de `backend/app/api/protocol.py` e `frontend/src/services/protocol.ts`.

## Ligações

| Entrada | Finalidade |
| --- | --- |
| `GET /api/health` | Indicar disponibilidade do backend e modo do robô. |
| `WS /api/ws/{sessionId}/{role}` | Emparelhar os dispositivos, trocar estado e sinalização e receber comandos. |
| `POST /api/sessions/{sessionId}/frames` | Receber uma amostra JPEG da Camera para análise. |

`sessionId` tem de 1 a 32 caracteres, com letras minúsculas, dígitos e hífen, começando por letra ou dígito. `role` é `driver` ou `camera`. O papel é atribuído ao aceitar a ligação. Uma segunda ligação com o mesmo papel na sessão recebe o erro `role-in-use` e fecha. Os papéis ficam disponíveis ao desligar.

O frontend usa a origem da página para chegar ao backend, com `ws://` no desenvolvimento em localhost e `wss://` ao abrir a aplicação por HTTPS.

## Comandos e estado

| Tipo | Sentido | Campos e efeito |
| --- | --- | --- |
| `arm` | Driver → servidor | `control` vale `manual` para ensaio simulado ou `tilt` para condução por inclinação. A etapa simulada permite armar com o Driver sozinho. Se autorizado, gera um novo `armId` entregue ao Driver no `status`. |
| `drive` | Driver → servidor | `armId`, `seq`, `throttle` e `steering`. Eixos em `[-1, 1]`. `seq` é inteiro crescente a partir de zero por autorização. |
| `stop` | Driver → servidor | `reason` vale `operator`, `input-unavailable` ou `video-unavailable`. Coloca ambas as rodas a zero e invalida `armId`. |
| `camera-status` | Camera → servidor | `streaming` é booleano. Reporta o estado da captura local. |
| `camera-token` | Servidor → Camera | `token` é a autorização temporária para o envio de JPEGs. |
| `motion-sample` | Driver → servidor | `seq` crescente e `rotationRate` com `alpha`, `beta` e `gamma` em graus por segundo. Telemetria disponível com o Driver sozinho. |
| `motion-ack` | Servidor → Driver | `seq` da amostra confirmada e `received` com o total aceite nessa ligação. |
| `status` | Servidor → ambos | `driverConnected`, `cameraConnected`, `cameraStreaming`, `pairId` e `robot` com `mode`, `left`, `right` e `stopReason`. Enviar `armId` apenas ao Driver autorizado. |
| `error` | Servidor → cliente | `code` estável, como `role-in-use`, `invalid-message`, `forbidden-message` ou `camera-unavailable`. |
| `traffic-alert` | Servidor → Driver | `label` começa com `stop-sign`. `score` é um valor de 0 a 1, dependente do detetor. |

No teste do giroscópio, o Driver envia apenas amostras novas a até 10 Hz. Cada eixo é um número finito ou `null` e pelo menos um eixo tem valor numérico. A primeira amostra tem confirmação imediata. Depois, o servidor confirma a amostra mais recente no momento de cada atualização, com pelo menos um segundo entre confirmações. O servidor fecha com `1008` após `invalid-message` para um frame inválido ou `forbidden-message` para um tipo ou papel sem autorização. [Spec do giroscópio](specs/02-teste-giroscopio.md).

Exemplo de comando:

```json
{"type":"drive","armId":"identificador-do-servidor","seq":42,"throttle":0.6,"steering":-0.2}
```

O backend rejeita valores fora da gama, comandos de papéis indevidos, autorizações expiradas e números de sequência repetidos ou antigos. O prazo de 300 ms começa quando a autorização é concedida e renova a cada comando válido recebido, usando o relógio monotónico do servidor. O browser envia o valor mais recente a 20–30 Hz, suspende envios sob acumulação de dados e limpa a autorização local ao parar ou perder a ligação. O servidor publica alterações de estado, incluindo expiração do prazo. [Contrato do controlo simulado](specs/03-controlo-simulado-inclinacao-stop.md).

`throttle > 0` corresponde a avanço e `steering > 0` a viragem para a direita. Para o movimento diferencial, calcular `left = throttle + steering` e `right = throttle - steering`. Quando algum eixo excede o limite, aplicar o mesmo fator de escala às duas rodas.

## Sinalização WebRTC

A Camera cria a oferta e o Driver devolve a resposta. As duas pontas encaminham candidatos ICE pelo mesmo WebSocket. Usar `pairId` gerado pelo servidor para a negociação atual. Ao trocar participantes ou reiniciar a transmissão, fechar o peer anterior, descartar os seus candidatos pendentes e negociar com o novo identificador.

```json
{"type":"offer","pairId":"par-atual","sdp":"..."}
{"type":"answer","pairId":"par-atual","sdp":"..."}
{"type":"ice-candidate","pairId":"par-atual","candidate":{"candidate":"...","sdpMid":"0","sdpMLineIndex":0}}
```

O Driver confirma chegada de frames antes de permitir inclinação e envia `stop` se perder o vídeo. O estado da Camera indica captura na origem.

## Amostras para visão

Atribuir um token temporário à Camera pelo WebSocket após o emparelhamento. No POST, enviar `Authorization: Bearer <token>`, `Content-Type: image/jpeg` e o JPEG no corpo. Invalidar o token ao sair da sessão. Começar com um limite de 256 KiB por imagem e apenas um envio em curso por Camera. O backend responde `202 Accepted` ao aceitar a amostra, substitui o frame anterior da sessão e deixa a deteção a cargo do processamento em segundo plano.
