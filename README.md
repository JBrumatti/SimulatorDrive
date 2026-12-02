# Thymio SmartDrive

Aplicação web para conduzir um Thymio por cabo USB ou Wireless em primeira pessoa. No modo **Driver**, vês o vídeo, usas pedais progressivos para acelerar ou travar e inclinas o telemóvel apenas para virar. O Driver não tem botão STOP; usa os pedais para abrandar ou travar. No modo **Camera**, um segundo telemóvel transmite a imagem da câmara traseira. Os dois modos têm uma vista em ecrã inteiro.

A aplicação usa o Thymio Device Manager (TDM), com cabo USB direto ao robô ou dongle Wireless emparelhado.

A interface do Driver dá prioridade ao vídeo: sensores/piscas em cima à direita,
avisos à esquerda, travão em baixo à esquerda, buzina ao centro e acelerador à
direita. Os controlos mantêm a posição quando aparecem popups. A vista deixa de
mostrar percentagens, ângulos e diagnóstico; ativação e erros aparecem quando necessários.

## Arrancar o projeto

Liga o robô por cabo USB ou o dongle emparelhado e abre o Thymio Suite. Na raiz do repositório, com Python 3.10+ e Node.js 22.12+ instalados, prepara o frontend e consulta o ID do robô no TDM.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
npm --prefix frontend ci
npm --prefix frontend run build
.venv/bin/python -m tdmclient list --tdmaddr=127.0.0.1
```

Se ainda não tens um ficheiro `.env` na raiz, copia `.env.example` para `.env`. Em cada arranque, o terminal pergunta **1. Wireless** ou **2. Cabo USB direto**. O backend usa o ID configurado para essa ligação ou procura no TDM; se encontrar vários robôs compatíveis, pede para escolher um. Os IDs opcionais são `SMARTDRIVE_TDM_USB_NODE_ID` e `SMARTDRIVE_TDM_WIRELESS_NODE_ID`. O antigo `SMARTDRIVE_TDM_NODE_ID` continua a servir para Wireless. Se quiseres ajustar a velocidade, define `SMARTDRIVE_THYMIO_BASE_SPEED`. Se tens `SMARTDRIVE_ROBOT_MODE` definido numa configuração antiga, remove-o.

```bash
.venv/bin/python -m uvicorn app.main:app --app-dir backend \
  --host 127.0.0.1 --port 8765 --proxy-headers --forwarded-allow-ips 127.0.0.1
```

No computador, abre <http://127.0.0.1:8765>. Para usar a câmara e os sensores nos telemóveis, abre um túnel HTTPS com acesso reservado à equipa. [Configuração do ngrok](docs/ambiente.md#acesso-nos-telemóveis-com-ngrok).

O mesmo menu aparece ao arrancar com `backend.app.monitor`. Para execução sem
terminal interativo, define `SMARTDRIVE_THYMIO_CONNECTION=usb` ou `wireless`;
o padrão `ask` pergunta sempre. O TDM identifica o modelo, mas não garante o
transporte físico: em USB, liga o cabo diretamente e retira o dongle durante o
primeiro ensaio. Um modelo Wireless também é aceite por cabo USB.

Abre o mesmo URL HTTPS do ngrok nos dois telemóveis. Entra como **Camera** num e **Driver** no outro, usando o mesmo identificador de sessão. Na Camera, toca em **Ativar câmara**. O FastAPI serve a página, a API e o WebSocket na mesma porta. Neste fluxo, o Vite compila o frontend durante `npm run build`.

No Driver, coloca o telemóvel de pé em paisagem, com o lado comprido na horizontal e o ecrã virado para ti. Toca em **Ativar direção**, mantém o pedal pretendido premido. Podes arrancar e voltar a arrancar com o telemóvel inclinado; não há validação ou pedido de centrar. A confirmação com o Thymio é automática; não há botão de armar. Se largares antes da confirmação, fica parado. O **Acelerador** pede avanço. **Travão / Ré** trava durante o avanço; para recuar, larga e volta a premi-lo quando os alvos das rodas estiverem confirmados a zero. O acelerador segue a mesma regra ao sair da marcha atrás: primeiro trava, depois exige um novo toque com zero confirmado para avançar. Cada rampa de aceleração vai de zero ao máximo em 3 segundos; largar abranda em 2 segundos e travar reduz do máximo a zero em 0,5 segundos. Premir ambos apenas trava. A curva aperta linearmente de 0° a 70° (35° é meia direção): a roda exterior mantém o alvo e a interior abranda até zero. As paragens automáticas por obstáculo ou perda de entrada/ligação cancelam a rampa e pedem paragem. Para o primeiro ensaio, mantém as rodas levantadas. [Guia de execução e comandos para Windows](docs/ambiente.md).

O Driver mostra **Sinal STOP detetado**, **Semáforo detetado** e paragem por obstáculo no canto superior esquerdo do vídeo. Os cartões são sobreposições e não deslocam os pedais nem alteram o layout. A Camera usa EfficientDet-Lite0 INT8 para as classes padrão `stop sign` e `traffic light`, ambas com limiar de **40%**. Não identifica cores. A deteção de passadeiras está indisponível neste modelo: foram retiradas as regras de placa portuguesa e de riscas no chão. A inferência é local; só o runtime/modelo são descarregados. [Funcionamento do reconhecimento](docs/reconhecimento.md).

O Driver inclui um desenho do Thymio com cinco sensores dianteiros e dois traseiros. Cada sensor preenche um, dois ou três segmentos a partir de 27%, 53% e 79%. As leituras chegam pelo backend e ficam cinzentas após um segundo sem dados recentes. A escala é intensidade de proximidade, não distância em centímetros. [Configuração da escala](docs/ambiente.md#painel-de-proximidade).

Se uma roda estiver no alvo máximo configurado e qualquer sensor ultrapassar
50%, o backend pede paragem automática. O Driver mostra **Obstáculo detetado!!!!
Paragem automática**. A mesma regra impede aplicar o máximo com um obstáculo já
presente. Larga o pedal e inicia um novo gesto para voltar a conduzir; não há
retoma automática. O desenho não apresenta título nem legenda percentual.

Por baixo do desenho, **← / →** ligam os piscas: os dois indicadores dianteiros
do lado escolhido e o traseiro desse lado piscam no Thymio. No ecrã, apenas o
botão correspondente pisca em âmbar após confirmação do robô. As setas têm a
mesma geometria SVG espelhada. O desenho dos sensores mostra só as leituras de
proximidade, sem animação dos piscas. Tocar no mesmo botão desliga só esse lado.
Ligar ambos ativa os quatro piscas no robô, incluindo os LEDs superiores, e faz
piscar ambos os botões no ecrã. Os piscas funcionam parados e não comandam a
direção. Uma paragem automática ou sair da sessão desliga-os. Os LEDs de bateria,
carregamento e cartão SD não são controláveis pela API.
[Funcionamento dos piscas](docs/protocolo.md#piscas).

## Painel do servidor

O botão **Buzina** no Driver reproduz o áudio do ficheiro local no altifalante do
Thymio. Copia o `P0.wav` preparado para a raiz de um microSD
FAT32 e insere-o com o Thymio desligado. Um toque inicia; outro para. O fim do
áudio, uma paragem automática ou a saída do Driver cancela a reprodução.
[Preparação do cartão e ficheiro](robot/sdcard/README.md).

Para arrancar com o painel, usa `backend.app.monitor` no lugar do comando `uvicorn` acima. Se já arrancaste o servidor, encerra-o com `Ctrl+C` para libertar a porta `8765`. O painel abre em `127.0.0.1:8766` e o ngrok continua a usar a porta `8765`. [Comandos para arrancar com o painel](docs/ambiente.md#painel-do-servidor).

No painel podes acompanhar as sessões, a telemetria, o estado do Thymio e as últimas 30 linhas do log de bancada. Usa **Ver câmara** na sessão selecionada para receber vídeo no PC por uma ligação WebRTC própria.

## Documentação

- [Arquitetura](docs/arquitetura.md) — aplicação, túnel, WebRTC e controlo do robô.
- [Protocolo](docs/protocolo.md) — ligações e mensagens entre o frontend e o FastAPI.
- [Plano de desenvolvimento](docs/plano.md) — etapas e trabalho pendente.
- [Reconhecimento visual](docs/reconhecimento.md) — STOP, semáforos, passadeiras e avisos no Driver.
- [Câmara em Python](docs/demo-efficientdet.md) — STOP e semáforos com EfficientDet padrão a 40%, num único comando.
