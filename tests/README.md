# Verificação dos alertas STOP

Na raiz do projeto, depois de instalar as dependências existentes:

```bash
node --experimental-strip-types --test --test-isolation=none tests/stopDetection.test.mjs tests/stopProtocol.test.mjs
.venv/bin/python -m unittest discover -s tests -p 'test_stop_alert.py' -v
npm --prefix frontend run build
```

Os testes Python usam um controlador que recusa qualquer comando de movimento e não estabelece ligação ao TDM.

## Ensaio de navegador

Requer Playwright disponível no ambiente e Google Chrome em `/usr/bin/google-chrome`. As variáveis `SMARTDRIVE_PLAYWRIGHT_MODULE` e `SMARTDRIVE_CHROME` permitem indicar outros caminhos. Os ficheiros de produção em `frontend/dist` têm de estar compilados.

Num terminal:

```bash
.venv/bin/python -m uvicorn serve_stop_alert:app --app-dir tests --host 127.0.0.1 --port 8875
```

Noutro terminal:

```bash
node tests/stopAlert.browser.mjs
```

Este servidor é exclusivo dos testes e usa o controlador simulado. O ensaio cria duas páginas com câmara sintética, verifica o fluxo de alertas com resultados controlados e, em separado, carrega o MediaPipe e o modelo reais. Guarda capturas em `/tmp/smartdrive-stop-ui`. Não valida o sinal físico da pista nem o desempenho dos telemóveis.


## Pedais progressivos

Na raiz de `SimulatorDrive`:

```bash
node --experimental-strip-types --test --test-isolation=none tests/pedals.test.mjs tests/stopDetection.test.mjs tests/stopProtocol.test.mjs
.venv/bin/python -m unittest discover -s tests -p 'test_*.py' -v
npm --prefix frontend run build
```

Para a integração de navegador, serve apenas os ficheiros compilados num
terminal, sem arrancar o backend físico:

```bash
.venv/bin/python -m http.server 8878 --bind 127.0.0.1 --directory frontend/dist
```

Noutro terminal:

```bash
node tests/pedals.browser.mjs
```

Requer Playwright e Chrome, configuráveis por `SMARTDRIVE_PLAYWRIGHT_MODULE`
e `SMARTDRIVE_CHROME`, tal como no teste de alertas. Podes mudar a origem com
`SMARTDRIVE_PEDALS_ORIGIN`. O teste intercepta o WebSocket e fornece sensores
sintéticos: não contacta TDM nem move o robô. Cobre toque, multitoque, teclado,
libertação/cancelamento, travagem antes de inverter, novo gesto com zero confirmado, confirmação atrasada de zero, início em marcha atrás, ausência de seletor e de botão STOP, início automático sem botão de armar, arranque e retoma com direção lateral sem centrar e alteração da direção durante confirmação, cancelamento antes de confirmação atrasada, perdas de
entrada/ligação, sequência e acesso aos controlos em ecrã inteiro. Guarda
capturas em `/tmp/smartdrive-pedals-ui`.


Os testes da direção também cobrem arranque inclinado sem validar centro,
retoma inclinada depois de parar, comando linear de 0° a 70° sem zona morta e
monotonia das curvas até à roda interior parada e pausa de 300 ms nas leituras. A perda prolongada ainda
pára a marcha, sem o antigo aviso vermelho. Nenhum destes ensaios move o Thymio.

`proximity.test.mjs` valida os limites 27/53/79%, o parser e a idade das amostras.
`test_proximity.py` verifica normalização, sequência/canal TDM, separação dos ACKs,
fila com a última amostra, entrada tardia e entrega apenas ao Driver. O ensaio
`pedals.browser.mjs` também verifica os 21 segmentos, leituras expiradas, dados
durante aceleração e o painel em ecrã inteiro, com telemetria simulada.

`test_obstacle_stop.py` valida a paragem ao máximo com qualquer sensor acima de
50%, fronteira estrita, curvas, marcha atrás, escala configurada, amostras
expiradas, obstáculo já presente e deteção durante uma confirmação de marcha.
O ensaio Chrome inclui aviso normal/inteiro, remoção do título/legenda, comando
zero após paragem recebida e ausência de retoma com o pedal mantido. Usa dados
simulados e não mede o tempo ou a distância de paragem no robô real.

`test_turn_signals.py` verifica estados pedido/confirmado, renovação e expiração,
sequência cíclica, cancelamento e ACKs atrasados, separação dos motores,
autorização por sessão, Driver/HTTPS e integração WebSocket. `turnSignals.test.mjs`
verifica as transições independentes e os campos opcionais do protocolo.
O ensaio Chrome cobre os botões independentes, setas SVG com dimensões iguais,
animação âmbar só nos botões e desenho dependente apenas das leituras. Verifica
que sensores zero continuam vazios com um/ambos os piscas e que leituras novas
atualizam o desenho durante os piscas; inclui confirmação pendente, troca/desligar,
recusa recuperável, condução com pisca e paragem automática, incluindo
ecrã inteiro nativo e expandido. Capturas `blinkers-*.png` em
`/tmp/smartdrive-pedals-ui`. A posição física dos LEDs e o rádio continuam por
ensaiar no equipamento real.

O modo `both` usa o código 3 no firmware e no ACK. Os testes verificam que uma
confirmação antiga de `both` não reativa luzes canceladas, que o protocolo aceita
o modo e que desligar só um botão mantém o outro. O navegador confirma ausência
do botão e da barra STOP; o comando interno de paragem e as proteções continuam
testados no backend. O teste de alertas de sinais STOP usa agora os pedais e a
saída como referências de acessibilidade, sem depender da antiga barra STOP.

`test_horn.py` testa WAV real preparado, pedidos/ACKs e fim natural, sequência
estável nas renovações, timeout, cartão ausente, separação dos motores,
Driver/HTTPS e WebSocket com controlo simulado. `horn.test.mjs` valida os campos
de estado e compatibilidade com servidores antigos. O navegador verifica o
botão normal/inteiro, iniciar/parar, fim natural durante aceleração, ausência de
cartão e cancelamento por paragem automática. Nenhum destes testes reproduz
áudio no robô real; é necessário copiar P0.wav para o microSD e ensaiar o som.
