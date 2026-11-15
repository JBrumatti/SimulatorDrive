# Teste do giroscópio no celular

## Objetivo

Abrir o Thymio SmartDrive no telemóvel pelo endereço HTTPS do ngrok, entrar como **Driver** e confirmar no computador que o FastAPI recebe leituras enquanto o aparelho roda. O Driver pode fazer o diagnóstico sozinho, em modo `simulated` e com as rodas a zero. [Etapa 2 do plano](../plano.md#2-controlo-simulado-e-stop).

## 1. Preparar o acesso por HTTPS

- Compilar o frontend, arrancar o FastAPI em `127.0.0.1:8765` e abrir o túnel. [Acesso nos telemóveis com ngrok](../ambiente.md#acesso-nos-telemóveis-com-ngrok).
- No telemóvel, abrir `/api/health` no URL HTTPS e confirmar `200` e `robotMode: simulated`. Depois abrir a página inicial e entrar como Driver. A sessão usa um WebSocket seguro na mesma origem.

## 2. Captar as leituras no Driver

- Em `frontend/src/services/sensors.ts`, ouvir `devicemotion` e ler `event.rotationRate.alpha`, `beta` e `gamma` em graus por segundo. O teste consiste em **girar** o celular e observar a variação durante o movimento. Para conduzir por inclinação mantida, uma etapa posterior usará ângulos de orientação e calibração. [W3C Device Motion](https://www.w3.org/TR/orientation-event/#device-motion).
- Ao entrar como **Driver**, abrir **Diagnóstico do giroscópio** e tocar em **Ativar giroscópio**. Se o navegador expuser `DeviceMotionEvent.requestPermission()`, chamá-lo diretamente no clique para que o Safari possa apresentar o pedido. Nos restantes navegadores, o clique inicia a escuta. Distinguir na interface HTTPS indisponível, permissão recusada e ausência de leituras válidas. [Permissões de movimento no WebKit](https://bugs.webkit.org/show_bug.cgi?id=201676).
- Enviar novas amostras válidas a até 10 Hz pelo WebSocket da sessão. Usar apenas a leitura mais recente se houver amostras a mais e saltar o envio se o WebSocket estiver a acumular dados. Parar a escuta e o envio ao sair, fechar a ligação ou pôr a página em segundo plano. Ao voltar à página, o utilizador pode ativar a leitura novamente.

## 3. Receber e confirmar no PC

Acrescentar ao [protocolo WebSocket](../protocolo.md#comandos-e-estado) uma mensagem de telemetria disponível para o Driver ligado, mesmo sem Camera. O servidor obtém a sessão e o papel a partir da ligação.

```json
{"type":"motion-sample","seq":12,"rotationRate":{"alpha":24.1,"beta":-3.2,"gamma":0.4}}
```

- `seq` é inteiro crescente por ligação. Aceitar taxas finitas e `null` para um eixo indisponível, com pelo menos um eixo numérico por amostra. Aceitar zero como leitura válida. Um frame inválido recebe `invalid-message`; telemetria enviada pela Camera recebe `forbidden-message`.
- Enviar `motion-sample` em JSON de texto. O servidor limita o texto a 1024 caracteres e fecha com `1008` após `invalid-message` ou `forbidden-message`.
- Guardar apenas a amostra mais recente, a hora de receção e o contador por ligação do Driver. Limpar esses dados quando a ligação terminar. No terminal do PC, registar a sessão, o contador e os valores mais recentes, no máximo uma vez por segundo.
- Confirmar a primeira amostra aceite e enviar atualizações no máximo uma vez por segundo, apenas ao Driver. Usar `motion-ack` com o último `seq` aceite e o contador `received`. O celular mostra **A aguardar leituras** até à primeira confirmação, **Dados recebidos pelo PC** durante o envio e **Sem dados recentes** se as confirmações pararem.

```json
{"type":"motion-ack","seq":12,"received":13}
```

## Aceitação

| Dado | Quando | Então |
| --- | --- | --- |
| FastAPI e ngrok em execução | Abrir `/api/health` e entrar como Driver pelo URL HTTPS | A rota responde `200` e a página confirma a ligação ao servidor. |
| Driver ligado sozinho num contexto seguro | Ativar o giroscópio, aceitar a permissão se pedida e girar o celular em duas direções | O contador cresce no PC e pelo menos um eixo varia durante o movimento. O celular confirma que o PC recebeu dados. |
| O celular está ligado e a enviar amostras | Deixá-lo imóvel e depois voltar a girá-lo | As taxas ficam próximas de zero em repouso e voltam a variar quando há rotação. |
| Acesso recusado ou sem leituras válidas | Tentar ativar o giroscópio | O celular identifica a situação e o servidor fica sem novas amostras dessa ligação. |
| O envio está ativo | Sair, mudar de app ou interromper a ligação | O contador no PC para de crescer depois de processar os frames já em trânsito e a interface deixa de indicar receção ativa. |
| Camera ligada ou frame inválido | Tentar enviar telemetria pela Camera ou enviar um pacote inválido pelo Driver | O servidor responde com o erro definido e a amostra fica fora do contador. |

Automatizar os casos de aceitação e rejeição de mensagens no backend e repetir o teste de ligação da etapa 1. Verificar a compilação do frontend e fazer o ensaio de movimento num celular real, no browser que será usado no projeto.
