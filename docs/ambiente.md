# Guia de execução

## Preparação

Usa Python 3.10 ou superior e Node.js 22.12 ou superior com npm. Para abrir a aplicação nos telemóveis, instala o agente ngrok e associa-o à tua conta. O token fica na configuração local do agente. [Instalação e autenticação do ngrok](https://ngrok.com/docs/gateway/endpoints/agent-cli-quickstart).

```bash
ngrok config add-authtoken O_TEU_TOKEN
```

Na raiz do projeto, cria o ambiente virtual e instala as dependências.

**Linux e macOS**

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
```

**Windows PowerShell**

```powershell
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
```

Em qualquer sistema, instala as dependências do frontend e gera `frontend/dist`.

```bash
npm --prefix frontend ci
npm --prefix frontend run build
```

O Vite gera os ficheiros do frontend durante a compilação. Em execução, o FastAPI serve esses ficheiros, a API e o WebSocket na mesma porta. Depois de uma alteração no frontend, volta a executar `npm --prefix frontend run build` e recarrega a página. A primeira compilação tem de estar pronta antes de arrancar o FastAPI.

## Execução no computador

Liga o robô diretamente por cabo USB ou liga o dongle Wireless emparelhado, abre o Thymio Suite e liberta o nó caso esteja ocupado no Aseba Studio. As dependências do projeto já incluem o `tdmclient`. Podes consultar os IDs no TDM local.

```bash
.venv/bin/python -m tdmclient list --tdmaddr=127.0.0.1
```

Em PowerShell, usa `.\.venv\Scripts\python.exe -m tdmclient list --tdmaddr=127.0.0.1`. Se ainda não tens um ficheiro `.env` na raiz, copia `.env.example` para `.env`. Arranca o backend a partir da raiz. Se a tua configuração ainda define `SMARTDRIVE_ROBOT_MODE`, retira essa variável do terminal e do `.env`. Mantém um único processo do backend e o TDM em localhost.

Em cada arranque, incluindo com o painel, aparece:

```text
Ligação ao Thymio:
  1. Wireless (dongle USB)
  2. Cabo USB direto
Escolhe [1/2]:
```

Escreve `1` ou `2` e Enter. A escolha não fica gravada: volta a ser pedida no
próximo arranque. Sem ID configurado para esse modo, o backend consulta o TDM
e usa o único robô compatível, ou mostra uma
lista se houver vários. A procura espera até dez segundos quando não há robô;
com uma lista compatível estável, pode terminar antes. O ID selecionado fica fixo
nas reconexões dessa execução. Se não encontrar nenhum ou o TDM não responder,
mostra o motivo e permite **Voltar a procurar** no terminal, sem reiniciar o backend.

Se o USB não aparecer, confirma primeiro o robô no Thymio Suite. O backend usa
o TDM local na porta 8596; o Aseba Studio instalado separadamente não o substitui.
`lsusb` e `/dev/serial/by-id/` ajudam a verificar se o Linux reconhece o dispositivo.
Se o Linux o reconhece mas o TDM não o mostra, a escolha USB no backend não consegue
criar esse nó. Mantém o Suite aberto e o robô livre de outro programa; depois
seleciona **Voltar a procurar**. Se o TDM devolver nós recusados pelo filtro, os
logs mostram ID, tipo e estado para diagnóstico.

No `tdmclient` 0.1.x, um tipo USB omitido na mensagem pode aparecer como `-1`,
apesar de representar o valor padrão `0` (Thymio II). O adaptador do SmartDrive
corrige esse caso ao ler a mensagem original. Valores desconhecidos explícitos
continuam a ser recusados; não é necessário editar a biblioteca no ambiente virtual.

No Linux, o TDM do Suite também precisa de acesso de leitura e escrita ao
dispositivo `/dev/bus/usb/…`, através de libusb. Ter acesso a `/dev/ttyACM0`
pelo grupo `dialout` não garante esse acesso USB. A regra fornecida cobre os
identificadores `0617:000a` e `0617:000c` e dá acesso ao grupo `plugdev`, sem
abrir o dispositivo a todos os utilizadores. Para a instalar, a partir da raiz:

```bash
sudo install -m 0644 robot/linux/99-smartdrive-thymio-usb.rules /etc/udev/rules.d/99-smartdrive-thymio-usb.rules
sudo udevadm control --reload-rules
```

O utilizador precisa de pertencer a `plugdev` na sessão atual (`id -nG`). Depois,
desliga e volta a ligar o cabo USB e abre o Thymio Suite. Se uma regra local já
existir com o mesmo nome, compara o conteúdo antes de a substituir.

Para fixar os IDs, define `SMARTDRIVE_TDM_USB_NODE_ID` e/ou
`SMARTDRIVE_TDM_WIRELESS_NODE_ID`. O antigo `SMARTDRIVE_TDM_NODE_ID` é alternativa
apenas para Wireless; não é reutilizado ao escolher USB. Um ID explícito não é
substituído automaticamente por outro se deixar de responder. Não uses o
`group id` como ID. O terminal tem prioridade sobre o `.env`; reinicia após mudar
o ID ou o modo.

O tipo TDM identifica o modelo, não garante o transporte físico. Wireless aceita
tipo 1; USB aceita tipos 0 e 1, incluindo um modelo Wireless ligado por cabo.
Simuladores são recusados. Para ensaiar USB sem ambiguidade, liga o cabo ao robô
e retira o dongle. O menu não muda a ligação física nem o emparelhamento.

Para execução sem terminal interativo, define `SMARTDRIVE_THYMIO_CONNECTION=usb`
ou `wireless` no ambiente ou `.env`. Também podes fixar o ID correspondente.
Com o padrão `ask`, sem terminal, o arranque falha com instrução explícita;
não escolhe silenciosamente. Se houver vários robôs sem terminal, o ID é obrigatório.

**Linux e macOS**

```bash
.venv/bin/python -m uvicorn app.main:app --app-dir backend \
  --host 127.0.0.1 --port 8765 --proxy-headers --forwarded-allow-ips 127.0.0.1
```

**Windows PowerShell**

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8765 --proxy-headers --forwarded-allow-ips 127.0.0.1
```

Abre <http://127.0.0.1:8765> e verifica <http://127.0.0.1:8765/api/health>. O resultado `{"status":"ok","robotMode":"thymio"}` confirma que o servidor está a responder. Se o robô ficar inacessível, o Driver e o painel indicam **Indisponível** e bloqueiam a marcha até o Thymio confirmar alvos a zero. Para armar, abre a aplicação por HTTPS.

## Acesso nos telemóveis com ngrok

Configura uma política do ngrok que autentique e autorize apenas a equipa. O identificador da sessão serve para emparelhar os dispositivos. Com o FastAPI em execução, abre o túnel num segundo terminal e confirma que o acesso é recusado a partir de uma janela sem sessão autorizada. [Restrição de acesso por email no ngrok](https://ngrok.com/docs/gateway/traffic-policy/examples/oauth-protection).

```bash
ngrok http http://127.0.0.1:8765 --traffic-policy-file caminho-da-politica.yml
```

Abre o URL **HTTPS** mostrado pelo ngrok nos dois telemóveis. Se a página de aviso do ngrok aparecer, toca em **Visit Site**. O túnel expõe a aplicação e a sinalização pela mesma origem. O navegador liga-se à sessão por `wss://`. Mantém o FastAPI e o ngrok ativos durante o ensaio e termina o túnel com `Ctrl+C`. [WebSockets no ngrok](https://ngrok.com/docs/using-ngrok-with/websockets).

### Arranque sem ID configurado

Um ID vazio ativa a procura de um Thymio físico no modo escolhido; não inicia
um modo de vídeo sem robô. O menu USB/Wireless não inclui simulação.

### Vídeo e ecrã inteiro

1. Liga os dois telemóveis à mesma rede Wi-Fi ou hotspot para o primeiro ensaio de vídeo.
2. Abre o URL HTTPS do ngrok num telemóvel, entra como **Camera** e escolhe um identificador como `teste-video`. Toca em **Ativar câmara** e concede acesso.
3. No outro telemóvel, abre o mesmo URL, entra como **Driver** com o mesmo identificador e confirma que recebes imagem.
4. Em cada modo, toca em **Ecrã inteiro**. No Driver, roda o telemóvel para a horizontal se aparecer a indicação. Confirma que os pedais, os piscas e **Sair do ecrã inteiro** estão acessíveis; não há botão STOP.

O vídeo WebRTC segue diretamente entre os dispositivos, sem servidores ICE externos configurados. Se ambos aparecem ligados mas falta vídeo, verifica as permissões da câmara e se a rede permite comunicação entre clientes. Depois, desativa e volta a ativar a câmara. [Detalhes do vídeo](protocolo.md#sinalização-webrtc).

### Interface do Driver

O vídeo ocupa a área principal. Sensores e piscas ficam no canto superior direito;
os avisos surgem à esquerda sem deslocar os controlos. Em baixo, tens travão à
esquerda, buzina e música ao centro e acelerador à direita. Toca em **Ativar direção** e
aceita a permissão quando necessário. O ecrã inteiro é acessível pelo ícone no
canto superior direito. Percentagens, ângulos, estados normais repetidos e
diagnóstico foram retirados da vista. As falhas de ligação/controlo continuam visíveis.

## Painel do servidor

Corre `npm run build` em `frontend/` para compilar a aplicação dos telemóveis e o módulo de vídeo do painel. Usa o comando abaixo a partir da raiz do projeto para arrancar as duas aplicações no mesmo processo e escolhe USB ou Wireless no terminal. Se outro servidor já estiver a usar a porta 8765, encerra esse processo antes de arrancar. A opção `--app-port` permite escolher outra porta para a aplicação e `--monitor-port` escolhe a do painel.

```bash
mkdir -p certs
.venv/bin/python -u -m backend.app.monitor \
  2>&1 | tee -a certs/thymio-bancada.log
```

Abre <http://127.0.0.1:8766> no computador. Mantém o ngrok apontado à porta da aplicação dos telemóveis, `8765` por defeito. As duas portas escutam em localhost. A página, os recursos e o WebSocket do painel são servidos pela porta 8766.

Ao ligar ou voltar a ligar, o painel recebe o estado atual das sessões, do Thymio e as últimas 30 linhas de `certs/thymio-bancada.log`. A seguir recebe apenas alterações, pelo WebSocket. **Pausar log** fixa o texto para leitura enquanto o restante painel continua a atualizar. **Retomar log** mostra as linhas mais recentes.

Seleciona uma sessão e clica em **Ver câmara**. A Camera tem de estar a capturar no telemóvel. O painel recebe vídeo por uma ligação WebRTC própria, mesmo quando só a Camera está ligada. O estado **Camera ↔ Driver** continua a mostrar o que o Driver reporta. A secção **Pré-visualização no PC** mostra o estado dos fotogramas recebidos no painel. Para o primeiro ensaio, usa a mesma rede Wi-Fi no PC e no telemóvel. Se a ligação de vídeo falhar com a captura ativa, usa **Tentar novamente**.

No Windows, usa PowerShell 7 para gravar o log em UTF-8. [Referência do Tee-Object](https://learn.microsoft.com/pt-br/powershell/module/microsoft.powershell.utility/tee-object?view=powershell-7.5).

```powershell
New-Item -ItemType Directory -Force -Path certs | Out-Null
.\.venv\Scripts\python.exe -u -m backend.app.monitor 2>&1 | Tee-Object -FilePath .\certs\thymio-bancada.log -Append
```

Define `SMARTDRIVE_BENCH_LOG` se o registo de bancada estiver noutro caminho.

## Ensaio físico pelo dongle

1. Levanta as rodas antes de armar. Abre a aplicação por HTTPS, com acesso reservado à equipa, e entra como **Driver**. Confirma **Thymio Wireless**, o estado **Desarmado** e os dois alvos a zero.
2. Desbloqueia a rotação e segura o telemóvel de pé em paisagem, com o lado comprido na horizontal e o ecrã virado para ti. Toca em **Ativar direção**. Podes arrancar com qualquer inclinação lateral, incluindo depois de parar; não é necessário centrar o telemóvel. Sem tocar nos pedais, confirma `0 / 0`. O botão de armar foi retirado: manter qualquer dos pedais premido pede automaticamente a confirmação ao Thymio. A rampa começa após a confirmação, se o mesmo gesto continuar premido; largar antes cancela o arranque.
3. Mantém **Acelerador** para avançar ou **Travão / Ré** para recuar a partir de alvos zero confirmados. Não existe seletor de mudanças. Se premires o pedal do sentido oposto enquanto o comando ainda está em movimento, apenas trava; para inverter é preciso largar e voltar a premir com rampa e alvos confirmados a zero. Acelerar demora 3 segundos do zero ao máximo; largar abranda do máximo até zero em 2 segundos e travar demora 0,5 segundos. Premir os dois pedais apenas trava e exige libertar ambos antes de retomar. Inclina lateralmente para virar: mais inclinação aperta a curva linearmente de 0° a 70°; aos 35° pede meia direção. A roda exterior mantém o alvo do pedal e a interior abranda até zero, sem inverter para virar. O indicador mostra o comando, não a velocidade medida. Confirma as duas orientações de paisagem. A confirmação atual refere-se a alvos de motor; a imobilização física precisa de ensaio no robô.
4. Trava nos dois sentidos de marcha e confirma as rodas paradas e `0 / 0`. Observa a paragem automática por obstáculo, perda de ligação e perda de entrada com as rodas levantadas.

## Configuração

| Variável | Valor padrão | Quando usar |
| --- | --- | --- |
| `SMARTDRIVE_THYMIO_CONNECTION` | `ask` | Menu em cada arranque. `usb` ou `wireless` permite execução sem pergunta. |
| `SMARTDRIVE_TDM_USB_NODE_ID` | Vazio | ID opcional para USB. Vazio: procurar no TDM e selecionar um robô. |
| `SMARTDRIVE_TDM_WIRELESS_NODE_ID` | Vazio | ID opcional para Wireless; tem prioridade sobre o ID antigo. |
| `SMARTDRIVE_TDM_NODE_ID` | Vazio | ID antigo, alternativa apenas para Wireless. Sem ambos os IDs Wireless, procurar no TDM. |
| `SMARTDRIVE_THYMIO_BASE_SPEED` | `40` | Magnitude do alvo de cada roda em linha reta com o acelerador a 100%, entre 40 e 500. A seleção de ligação não altera este limite. |
| `SMARTDRIVE_PROXIMITY_REFERENCE` | `5000` | Leitura bruta correspondente a 100% no painel de proximidade; inteiro de 1 a 32767. |
| `SMARTDRIVE_TRAFFIC_LIGHT_MIN_SIZE` | `0.12` | Fração do lado curto do fotograma usada para a zona de travagem no vermelho. [Calibração na pista](reconhecimento.md#paragem-no-vermelho). |
| `SMARTDRIVE_BENCH_LOG` | `certs/thymio-bancada.log` | Caminho do log lido pelo painel, se usares outro ficheiro. |

O backend lê o ID e a velocidade a partir do `.env` da raiz do projeto. As variáveis definidas no terminal têm prioridade. O watchdog atual usa 300 ms definidos no código. Os tempos da rampa estão em `frontend/src/services/pedals.ts`; após alterá-los, recompila o frontend. Paragem por obstáculo, perda de foco, página oculta, leituras de direção expiradas e perda de ligação cancelam a rampa e as entradas; não retomam a aceleração anterior. Para voltar a conduzir é preciso um novo gesto num pedal; a confirmação de marcha volta a ser automática.


### Direção como volante

A orientação lateral de 0° pede linha reta. A direção cresce linearmente até
70° para cada lado, sem zona morta de 5° nem bloqueio de arranque. O ângulo não
é apresentado no Driver; não há calibração ou recentragem obrigatória, nem depois de parar.
A paragem continua a exigir um novo gesto para voltar a conduzir.

O raio mínimo de curva mantém-se: com alvo 150, a 35° pede 150/75 e a 70° pede
150/0 (espelhado para a esquerda). Só mudou o ângulo necessário para pedir cada
curva. Os alvos não são medições de velocidade nem comprovam imobilização física.

Pausas inferiores a 750 ms nas leituras não provocam o antigo aviso de leituras
interrompidas. Uma ausência prolongada continua a parar a marcha; não há retoma
automática. Paragem por obstáculo, perda de foco, segundo plano, rotação do ecrã e perda de ligação
mantêm a paragem. Os limites Python e Aseba observados atualmente são 500 e não
foram aumentados nesta alteração; o ensaio físico deve começar a baixa velocidade.

## Painel de proximidade

Após atualizar o projeto, recompila com `npm --prefix frontend run build`, reinicia
o backend e atualiza a página do Driver. O backend carrega automaticamente o
`robot/aseba/watchdog.aesl` atualizado ao estabelecer a ligação TDM; não precisas
de carregar outro programa manualmente.

Os sete sensores `prox.horizontal` aparecem em redor do desenho: cinco à frente
e dois atrás. A percentagem é `clamp(leitura / referência × 100, 0, 100)`.
Em `.env`, `SMARTDRIVE_PROXIMITY_REFERENCE=5000` é a referência inicial ajustável,
não um máximo físico garantido. Mede as leituras no teu robô para calibrar a
escala; a cor, o material e a posição do obstáculo influenciam a resposta.

Abaixo de 27% ficam vazios; a partir de 27%, 53% e 79% enchem um, dois e três
segmentos, respetivamente. Sem amostras recentes durante um segundo ficam
cinzentos. O desenho aparece sem título nem legenda percentual.

Com uma roda no alvo máximo configurado, uma amostra recente acima de 50% em
qualquer dos sete sensores pede paragem automática no backend, em avanço ou
marcha atrás. A regra também verifica comandos máximos ainda pendentes. Exatamente
50% não dispara e abaixo do máximo não existe esta paragem por proximidade.
O Driver mostra «Obstáculo detetado!!!! Paragem automática» até ao próximo
arranque. É necessário largar o pedal e iniciar novo gesto; manter premido não
retoma a marcha. Máximo refere-se ao alvo de motor, não a uma medição de velocidade.
O tempo e a distância de paragem ainda precisam de ensaio físico.

### Piscas

Recompila o frontend e reinicia o backend para carregar o Aseba atualizado.
No Driver, toca em **←** ou **→** abaixo do desenho; o mesmo botão desliga e o
outro liga esse lado sem desligar o primeiro. Ambos ligados ativam os quatro piscas: todos os LEDs controláveis piscam, incluindo o círculo e os RGB superiores. Espera pela confirmação do Thymio. Podes usá-los parado, sem ativar direção ou pedir marcha. Uma paragem automática ou a saída da sessão cancela os piscas. Não há botão STOP.

No ecrã só os botões piscam, em âmbar, com setas SVG iguais e espelhadas. O
desenho dos sensores continua a mostrar apenas proximidade, sem acender ou
piscar por causa dos piscas. Podes mudar a cor visual em `--turn-signal-color`
no CSS e recompilar o frontend. Os LEDs físicos de proximidade têm vermelho fixo.

No ensaio físico, confirma primeiro com o robô parado: esquerda deve piscar os
dois LEDs frontais esquerdos e o traseiro esquerdo; direita os simétricos.
Confirma que o centro não pisca, que os outros LEDs respondem à proximidade e
que desligar o backend interrompe os piscas após cerca de 1 s. Depois verifica
condução, travagem e paragem automática com piscas ligados. Estes ensaios físicos
ainda não foram executados no equipamento real.

### Máximos

O botão **Máximos** do Driver, ao lado da Buzina e da Música, acende o flash do
telemóvel em modo Camera. É preciso o Chrome para Android e a câmara traseira com
flash. Noutros navegadores ou telemóveis, o Driver mostra "Flash indisponível no
telemóvel da Camera". O flash gasta bateria e aquece o telemóvel.

No ensaio físico, confirma:
- o flash acende menos de 1 s depois do toque e apaga com o segundo toque;
- desativar e voltar a ativar a câmara reacende o flash;
- sair do Driver apaga o flash;
- com os máximos ligados, as folhas vermelha, amarela e verde continuam a ser
  lidas à distância de paragem.

Regista o modelo do telemóvel. Estes ensaios ainda não foram feitos.

### Buzina e música

**Buzina** toca um "bi-bi" gerado pelo próprio Thymio: dois toques de onda
quadrada a 440 Hz, com cerca de 0,75 s no total, sem precisar de cartão. Cada
toque no botão toca o "bi-bi" completo; tocar durante o som recomeça-o. O
Thymio só reproduz um som de cada vez: a buzina interrompe a música e a música
não retoma sozinha.

No ensaio físico, confirma sem cartão: a buzina toca e não aparece aviso de
cartão; dois toques seguidos recomeçam o som; com a música a tocar, a buzina
interrompe-a. Estes ensaios ainda não foram feitos no robô real.

**Música** usa o ficheiro do cartão microSD.

O ficheiro `robot/sdcard/P0.wav` está preparado a partir do MP3 de
`backend/app/robot/music`, com o áudio completo. Usa cartão FAT32, de preferência
pequeno (o utilizador indicou 2 GB ou menos). Formatar apaga os ficheiros;
se já é FAT32 não é necessário formatar. Copia P0.wav para a raiz, ejeta-o e
insere-o com o Thymio desligado. Reinicia o backend e atualiza o Driver.

**Música** funciona com um toque para iniciar e outro para parar. Não precisa de
ativar direção e não inicia motores. O Driver mostra confirmação pendente,
reprodução ativa e cartão ausente; repetir ou sair da sessão não deixa um
pedido antigo reiniciar o áudio. Para regenerar: `.venv/bin/python robot/prepare_horn.py`
(FFmpeg instalado). [Guia do cartão](../robot/sdcard/README.md).
