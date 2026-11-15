# Controlo simulado por inclinação e STOP

## Objetivo

Conduzir o Thymio simulado a partir do celular em modo Driver e observar os alvos das rodas esquerda e direita. O Driver pode conduzir sozinho ou com uma Camera ligada à sessão. O ensaio usa HTTPS no celular e abrange apenas o modo `simulated`. O vídeo e o robô físico ficam nas etapas seguintes. [Plano de desenvolvimento](../plano.md#2-controlo-simulado-e-stop).

Nesta etapa, `arm` com `control: "tilt"` está disponível em modo simulado mesmo sem vídeo. Na etapa de vídeo, a autorização por inclinação passa a depender da chegada de frames ao Driver. O modo manual previsto no plano pode ser tratado como ensaio separado.

## Fluxo do Driver

1. Entrar na sessão. A interface indica **Desarmado** e ambas as rodas começam a zero.
2. Tocar em **Ativar inclinação** para iniciar a leitura de `deviceorientation`. Chamar `DeviceOrientationEvent.requestPermission()` diretamente no clique quando o navegador disponibilizar esse método. Indicar falta de HTTPS, permissão recusada ou ausência de leituras válidas e manter a marcha desarmada.
3. Segurar o celular na horizontal, em qualquer um dos dois sentidos de paisagem, com o ecrã virado para si. Tocar em **Calibrar neutro** para guardar os ângulos da última leitura válida, recebida há menos de 150 ms, e o sentido de paisagem atual. Recalibrar exige desarmar primeiro.
4. Voltar à zona neutra e tocar em **Armar marcha**. O Driver começa a enviar comandos após receber a autorização do servidor. A interface distingue autorização pendente, marcha armada, paragem confirmada e ligação interrompida.
5. Tocar em **STOP** para suspender os envios imediatamente e pedir a paragem ao servidor. O botão fica visível durante a condução. A confirmação vem no estado do servidor. Para retomar, voltar ao neutro e tocar novamente em **Armar marcha**.

A vista Driver mostra os dois alvos normalizados devolvidos pelo servidor e o motivo
da última paragem. A inclinação usa os ângulos `beta` e `gamma`, em graus. O teste anterior mede velocidades de rotação em graus por segundo e continua disponível como diagnóstico. [Eventos de orientação e movimento](https://www.w3.org/TR/orientation-event/), [spec do giroscópio](02-teste-giroscopio.md).

## Mapeamento inicial

- Usar as bordas do ecrã como o Driver as vê em paisagem. Afastar a borda superior gera avanço e aproximá-la gera marcha atrás. Baixar a borda direita gera viragem à direita e baixar a esquerda gera viragem à esquerda.
- Em paisagem, a variação de `gamma` alimenta o avanço e a de `beta` alimenta a direção. Ao ultrapassar a posição vertical, compensar a mudança de representação dos ângulos quando `|beta| > 90°`. Usar `gamma + 180°` para a inclinação longitudinal e `sinal(beta) × (180° - |beta|)` para a lateral. Aplicar a mesma conversão à leitura atual e ao neutro e usar a diferença angular mais curta em cada eixo. Inverter os sinais dos dois eixos no sentido oposto e escolher os sinais de modo a que avanço e direita sejam positivos nos dois sentidos.
- Aplicar a cada eixo uma zona morta de 5° e saturação a 25°. Até 5°, devolver zero. Entre 5° e 25°, escalar linearmente de zero a um, mantendo o sinal. A partir de 25°, limitar a magnitude a um. São valores iniciais a confirmar no celular.
- Aceitar apenas leituras com ambos os ângulos finitos. Mudar o sentido de paisagem, passar para retrato ou perder a identificação da orientação do ecrã invalida a calibração e impede armar. Se a marcha estiver armada ou a autorização estiver pendente, suspender os comandos e solicitar STOP com `input-unavailable`. Para retomar, calibrar e armar de novo no sentido de paisagem atual.
- Calcular os alvos `left = throttle + steering` e `right = throttle - steering`. Dividir ambos por `max(1, abs(left), abs(right))`. Com `throttle = 0.8` e `steering = 0.6`, os alvos são aproximadamente `1` e `0.143`.

## Contrato e paragem

| Mensagem | Comportamento nesta etapa |
| --- | --- |
| `{"type":"arm","control":"tilt"}` | Apenas o Driver pode pedir autorização. O cliente exige calibração, leitura recente, página visível e ambos os eixos no neutro. O servidor em modo simulado gera um novo `armId` quando a sessão está desarmada e publica o estado. Um pedido repetido enquanto armado é rejeitado e mantém a autorização atual. |
| `{"type":"drive","armId":"id-atual","seq":0,"throttle":0.5,"steering":0}` | Aceitar apenas do Driver atual, com autorização ativa, eixos finitos em `[-1,1]` e sequência inteira não negativa e estritamente crescente por autorização, a começar em zero. Publicar o estado quando os alvos mudarem. |
| `{"type":"stop","reason":"operator"}` | Aceitar do Driver mesmo se já estiver desarmado. Colocar os alvos a zero, invalidar a autorização e publicar o estado. Usar `input-unavailable` se a entrada deixar de estar disponível. |
| `status` | Preservar os campos existentes, incluir `robot.mode: "simulated"`, os alvos normalizados e `robot.stopReason`. Entregar `armId` apenas ao Driver autorizado. Omiti-lo ao desarmar. |

O Driver envia o comando mais recente a 25 Hz enquanto armado, incluindo zero no neutro. Envia apenas se a ligação estiver aberta, a entrada tiver menos de 150 ms e não houver dados acumulados no WebSocket. Uma leitura inválida isolada é descartada. A última leitura válida conserva o seu prazo original de 150 ms. Se esse prazo vencer, a orientação do ecrã mudar ou a página ficar em segundo plano, o Driver suspende os envios, limpa a autorização local e tenta enviar `stop` com `input-unavailable` se a ligação estiver aberta. O campo opcional `inputCause` regista `reading-expired`, `orientation-changed` ou `page-hidden`. Fechar ou perder a ligação também limpa a autorização local. Uma resposta tardia a um pedido de autorização anterior ao STOP não pode reativar a interface.

O watchdog usa o relógio monotónico do servidor. O prazo de 300 ms começa ao armar e renova a cada `drive` válido, mesmo com alvos a zero. Ao atingir o prazo ou desligar o Driver, o servidor zera as rodas, invalida o `armId` e publica o estado aos participantes ainda ligados. Usar `watchdog-timeout` e `driver-disconnected` como motivos, respetivamente. O servidor rejeita um comando recebido com prazo já vencido, mesmo se a tarefa do watchdog ainda não tiver corrido.

Comandos de autorizações antigas, sequências repetidas e pedidos de armar enquanto armado recebem `invalid-message` com `recoverable: true` e o tipo do comando em `command`. A ligação, os alvos e o prazo mantêm-se. Frames malformados e mensagens de papéis indevidos seguem a política de fecho do protocolo. O desligamento da Camera não altera a autorização nesta etapa. Os alvos, autorizações e prazos pertencem a cada sessão. [Protocolo](../protocolo.md#comandos-e-estado).

## Critérios de aceitação

| Dado | Quando | Então |
| --- | --- | --- |
| Driver sozinho em HTTPS | Ativa a inclinação, calibra e arma em neutro em cada sentido de paisagem | Recebe autorização e vê os dois alvos a zero. |
| Driver armado | Afasta e aproxima a borda superior, baixa a direita e depois a esquerda e mantém uma inclinação | Os mesmos gestos produzem os mesmos sinais e a mesma diferença entre rodas nos dois sentidos de paisagem. A inclinação mantida continua a gerar um alvo enquanto chegam leituras. |
| Driver armado | Volta ao neutro ou combina avanço e viragem além do limite de uma roda | O neutro põe ambas as rodas a zero mantendo a autorização. A saturação preserva a proporção entre rodas. |
| Rodas com alvo diferente de zero | Toca em STOP e chega outro comando com o `armId` anterior | O servidor publica zero e retira a autorização. O comando tardio não altera os alvos. Rearmar gera outro `armId` e a sequência começa em zero. |
| Driver armado | Perde a ligação ou fica 300 ms sem um novo comando válido | O servidor desarma e zera os alvos. Comandos inválidos, duplicados ou antigos não prolongam o prazo. |
| Permissão recusada, leituras ausentes ou ecrã em retrato ou sentido de paisagem desconhecido | Tenta armar ou perde a entrada durante a marcha | A interface indica a causa, impede armar sem entrada válida e solicita a paragem se estava em marcha. O watchdog cobre a falta de entrega do STOP. |
| Driver armado num sentido de paisagem | Roda o celular para o sentido oposto | O servidor para e desarma a marcha. Para voltar a conduzir, o Driver calibra e arma no novo sentido. |
| Camera e outra sessão ligadas | A Camera tenta comandar, a Camera sai ou o Driver da primeira sessão para | A Camera não controla as rodas. A sua saída não interrompe a marcha simulada. A outra sessão mantém o seu próprio estado. |

Automatizar o mapeamento, a autorização, o isolamento e a expiração. No celular, repetir em HTTPS por ngrok nos dois sentidos de paisagem e confirmar o sinal dos eixos, a inclinação mantida e o STOP na interface. Validar nestes ensaios os valores iniciais de sensibilidade e tempo de validade da leitura.
