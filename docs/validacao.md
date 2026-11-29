# Plano de validação

Preparar o Thymio Wireless, o dongle, o FastAPI e o endereço HTTPS reservado à equipa. Levantar as rodas antes de armar no ensaio de bancada. [Guia de execução](ambiente.md#ensaio-físico-pelo-dongle).

## Funcionalidades atuais

| Ensaio | Resultado esperado |
| --- | --- |
| Dois papéis na mesma sessão | Driver e Camera veem o emparelhamento. Um segundo Driver é rejeitado. Sessões diferentes ficam isoladas. |
| Disponibilidade do Thymio | Sem ID configurado, o servidor recusa o arranque. Com ID e sem ligação ao robô, o Driver e o painel indicam indisponibilidade, mostram alvos desconhecidos e bloqueiam a marcha. |
| Pedais e direção | Em ambas as orientações de paisagem, ativar a direção com pedais soltos mantém `0 / 0`. Não existe botão de armar: o primeiro gesto num pedal pede confirmação; só inicia a rampa se ainda estiver premido quando o robô responder. O acelerador pede avanço; o pedal Travão / Ré pode iniciar recuo com zero confirmado. Verificar 3 s até ao máximo, 2 s de desaceleração e 0,5 s de travagem. A inclinação lateral continua a virar. |
| Base configurada a 200 | Com as rodas levantadas, manter o acelerador premido até obter `200 / 200` em avanço e `-200 / -200` em marcha atrás. Testar a inclinação lateral em ambos os sentidos e confirmar que a magnitude de cada alvo nunca passa de 200. |
| Repouso e inversão | Largar os pedais até confirmar `0 / 0` mantém a autorização. Não existe seletor. Premir o pedal do sentido oposto trava sem inverter, mesmo mantendo-o depois de chegar a zero. Largar e voltar a premir só inverte com rampa e alvos confirmados a zero. Ambos premidos apenas travam e exigem libertar ambos para retomar. |
| Paragem automática e comandos atrasados | Os alvos vão a zero e um comando de uma autorização anterior não volta a mover as rodas. O Driver não tem botão STOP. |
| Driver desligado, sensores indisponíveis ou ecrã rodado | Ambos os motores param. É necessário fazer um novo gesto num pedal para pedir confirmação automática; a aceleração antiga não regressa e não é necessário centrar a direção. |
| Vídeo interrompido ou congelado | O Driver assinala a perda de imagem. |
| Ecrã inteiro | A Camera mantém a pré-visualização. No Driver em paisagem, vídeo, pedais, piscas e saída ficam acessíveis, sem botão STOP. |
| Aviso de sinal STOP | A Camera e o Driver da mesma sessão mostram **Sinal STOP detetado** após confirmação em dois fotogramas. O aviso aparece também em ecrã inteiro, mantendo pedais e saída acessíveis. Duas análises negativas ou o fim da captura limpam o aviso. |
| Quatro piscas | Os botões ligam cada lado independentemente. Ambos ligados fazem piscar todos os LEDs controláveis, incluindo os superiores, e o desenho completo. Desligar um deixa o outro lado. |
| Falha do backend ou do dongle | O temporizador local do Thymio para os motores. Fazer primeiro com rodas levantadas. |
| Permissões no Safari | A app mostra o erro quando o acesso é recusado e permite tentar de novo. Ao fechar a Camera, a captura termina. |

## Painel no PC

Arrancar o servidor nas portas padrão com o ID do Thymio configurado. Apontar o ngrok com política de acesso a `127.0.0.1:8765` e abrir o painel em `127.0.0.1:8766`. [Guia de execução](ambiente.md#painel-do-servidor).

| Ensaio | Resultado esperado |
| --- | --- |
| Estado inicial e ligação aberta durante 60 segundos | O painel recebe as sessões e o fim do log. A telemetria, o estado do Thymio e as novas linhas chegam pelo WebSocket à medida que mudam. O separador Rede não mostra GET periódicos. |
| Interromper o WebSocket e alterar sessões ou escrever no log | O painel indica a interrupção e recupera o estado atual com um novo `snapshot`. |
| Abrir e fechar **Ver câmara** com o Driver a receber vídeo | O painel recebe fotogramas e o Driver mantém a reprodução durante a abertura e o fecho. Repetir com só a Camera na sessão. |
| Trocar de sessão, parar a captura e fazer cair a ligação da Camera | A vista anterior fecha ao mudar de sessão. A vista pedida limpa a imagem quando perde a Camera e volta a negociar quando a mesma sessão tiver captura ativa. |
| Pausar o log e repetir as mudanças de vídeo | A janela fica fixa até **Retomar log**. Ao retomar, aparecem logo as últimas linhas do ficheiro. |
| Verificar o isolamento | A página e o WebSocket do painel funcionam em 8766. Em 8765 e no ngrok, os caminhos `/monitor-assets/` e os antigos `/api/monitor` e `/api/monitor/log` não servem dados do painel. O upgrade de `/api/monitor/ws` é recusado. A aplicação dos telemóveis e o WebSocket das sessões continuam acessíveis. |
| Thymio real em repouso com os dois vídeos ativos | O painel mostra o Thymio desarmado e com os dois alvos a zero. Confirmar que novas mensagens reais `TDM confirmado: sd_probe` aparecem no painel e no ficheiro de log enquanto a imagem continua nos dois recetores. |

## Ensaios previstos

- Confirmar desarme por falha de vídeo após implementar a paragem associada.
- Ensaiar a proteção por proximidade durante a marcha, em vários ângulos e distâncias.
- Validar a deteção do sinal STOP sob várias distâncias, ângulos e condições de luz. Incluir objetos vermelhos como casos negativos. Confirmar o popup no Driver em ecrã inteiro nativo, entrada tardia durante uma deteção e limpeza ao desativar a Camera. A deteção é informativa.

### Evidência da integração do aviso STOP

Em 2026-11-23, passaram seis casos automatizados da deteção, três casos do parser do frontend e sete testes Python de validação, sessões e WebSocket. O controlador dos testes recusa qualquer comando de movimento.

O ensaio de navegador usou Chrome com duas páginas, vídeo de câmara sintética e o WebSocket real de um servidor isolado. Confirmou o aviso na Camera e no Driver, entrada tardia, vista normal em retrato, ecrã inteiro nativo e vista expandida em paisagem, limpeza após deteções negativas e falha do detetor, manutenção do vídeo e acesso a STOP e saída. O runtime MediaPipe e o modelo reais também carregaram e analisaram a câmara sintética sem sinal STOP.

O reconhecimento positivo desse fluxo foi exercitado com resultados de deteção controlados. O ensaio com o sinal impresso, os telemóveis pelo ngrok e o desempenho no equipamento final continuam pendentes. Não foi realizado ensaio de movimento com o Thymio para esta alteração.

## Latência

Metas iniciais da proposta, a confirmar com o equipamento:

| Medida | Meta inicial | Método |
| --- | --- | --- |
| Pedal → primeiro comando / movimento | Registar separadamente | Filmar o toque, a rampa apresentada e a primeira rotação da roda; a rampa progressiva pode começar abaixo do limiar de movimento do motor. |
| Câmara → ecrã do Driver | Abaixo de 150 ms | Apontar a Camera para um cronómetro e filmar o cronómetro e a sua imagem no Driver no mesmo enquadramento. |
| Ausência de comandos | Watchdog de 300 ms | Cortar os comandos durante a marcha. Medir o tempo até ao alvo zero e, separadamente, até à imobilização. Repetir com corte do dongle. |
| Obstáculo detetado → imobilização | Registar a medição | Filmar a deteção, o comando zero e o fim do movimento no mesmo enquadramento. |

Registar a mediana e o percentil 95 com pelo menos 20 amostras por condição, junto com a taxa de fotogramas da gravação de medição. Repetir com a análise de imagem quando estiver disponível.

## Demonstração

Com a câmara montada, verificar a estabilidade do suporte e a bateria. Abrir o mesmo URL nos dois telemóveis, ligar Camera e Driver à sessão, confirmar o vídeo, ativar a direção com o telemóvel em paisagem e iniciar a condução com um gesto no acelerador. Depois de validar os ensaios de bancada, percorrer a pista a baixa velocidade, travar com os pedais e repetir um ensaio de perda de ligação. Incluir o alerta de sinal STOP.


### Evidência dos pedais progressivos

Em 2026-11-25, passaram oito testes determinísticos da rampa e direção, os
nove testes Node existentes de deteção/parser e doze testes Python de protocolo,
controlador e alertas STOP. O frontend e o painel compilaram com TypeScript.

O ensaio Chrome dos pedais usou o frontend compilado, sensores sintéticos e
um WebSocket simulado; não contactou o TDM. Verificou aceleração, libertação
fora do botão, marcha atrás, teclado, multitoque, prioridade do travão,
cancelamento de toque, perda de captura, STOP, rearmar, autorização atrasada,
perda de leitura/direção/foco/visibilidade, desconexão e sequência. Confirmou
acesso aos pedais e STOP em ecrã inteiro nativo e expandido. Capturas em
`/tmp/smartdrive-pedals-ui`.

A verificação física dos tempos, motores e gestos nos telemóveis reais está
pendente. Os ensaios devem usar valores aceites pelo programa Aseba atual
(até 200), pois o limite Python de 500 observado é uma alteração anterior e
não foi modificado neste trabalho.


Na revisão para retirar o botão de armar, os 17 testes Node e a compilação
voltaram a passar. O ensaio Chrome também verificou ausência de autorização
automática ao entrar/ativar direção, primeiro gesto no acelerador com
confirmação automática, rampa iniciada apenas após confirmação enquanto o
gesto continua premido, e cancelamento por libertação, cancelamento de toque,
perda de captura, travão e STOP durante a espera. O ensaio físico continua
pendente.


### Dois pedais sem seletor (2026-11-28)

Passaram 20 testes Node (11 de pedais/direção e 9 existentes), 12 testes Python
e a compilação da aplicação/painel. O navegador confirmou que o pedal oposto
trava sem inverter durante o mesmo gesto e que a inversão exige novo gesto
com rampa e alvos zero confirmados. Também verificou confirmação zero atrasada,
início pelo pedal de marcha atrás, cancelamento antes da autorização, dois
pedais simultâneos, STOP, perdas de entrada/ligação e ecrã inteiro.

Os ensaios usaram sensores e WebSocket simulados. A aplicação confirma alvos
de motor, não mede a imobilização física. Falta ensaiar a inércia, os gestos e
a paragem no Thymio real, primeiro com rodas levantadas.


### Correção do bloqueio no arranque

Removida a exigência de direção centrada para iniciar e a paragem indevida por
inclinação lateral durante a autorização. Os dois eixos continuam zero enquanto
se aguarda confirmação. A direção atual e a rampa só entram após confirmação,
com gesto mantido. A vista distingue A preparar de Parado e apresenta causas de
perda de entrada. Passaram compilação, 20 testes Node e o ensaio Chrome completo,
incluindo direção já inclinada no arranque, alteração durante confirmação,
cancelamento, STOP e ausência de retoma automática após perda de foco.
Não foi feito ensaio físico nem confirmada a causa exata no telemóvel do utilizador.


### Centro em repouso e curvas progressivas

Passaram 24 testes Node, 15 testes Python, a compilação da aplicação/painel e
os testes Chrome com sensores e ligação simulados. Foram verificados centro
inicial a 0° ±5°, centro mantido durante curva, nova validação depois de rampa
e alvos zero confirmados, curva progressiva até 30° e roda interior zero,
pausa de 300 ms nas leituras sem corte, perda prolongada com paragem e sem
retoma automática, STOP, marcha atrás e ecrã inteiro.

O aviso vermelho de leituras interrompidas foi removido. O prazo das amostras
passou de 150 para 750 ms; os watchdogs de comunicação não mudaram. Os limites
Python/Aseba já se encontram em 500 por alteração anterior do utilizador e
não foram aumentados neste trabalho. É necessário reiniciar o backend para
usar a nova mistura de rodas. Falta validar tempos, aderência, raio de curva
e imobilização física no Thymio real.


### Direção linear até 70° e arranque sem centrar

A direção passou a `clamp(ângulo / 70, -1, 1)`, sem zona morta de 5° e sem
validação/recentragem de centro. A mistura de rodas mantém a mesma curva máxima.
Passaram 24 testes Node, a compilação TypeScript/Vite e o ensaio Chrome com
sensores e ligação simulados: arranque inclinado, retoma inclinado após paragem,
arranque de marcha atrás a −70°, direção máxima a 70°, autorização a zero, STOP,
perdas de entrada e ecrã inteiro. Falta validar a condução no Thymio real.

### Painel dos sete sensores de proximidade

Passaram 29 testes Node, 25 testes Python, a compilação TypeScript/Vite e o ensaio
Chrome com frontend compilado e telemetria simulada. Foram verificados os limites
27/53/79%, os sete grupos de três segmentos, idade de amostras antigas e em fila,
expiração, canal e sequência TDM, independência dos ACKs, entrega só ao Driver e
rejeição de sensores publicados por clientes. A aceleração continua durante a
receção de sensores e STOP/pedais/saída estão acessíveis em ecrã inteiro nativo e
expandido. Capturas em `/tmp/smartdrive-pedals-ui`.

Pendente no Thymio real: compilar/carregar o programa Aseba atualizado pelo TDM,
confirmar as posições dos sensores, calibrar `SMARTDRIVE_PROXIMITY_REFERENCE` e
ensaiar a transmissão por rádio em simultâneo com comandos de condução. A
referência inicial 5000 representa intensidade, não distância em centímetros.
Os testes automatizados não ligaram ao TDM nem moveram motores.

### Paragem automática ao máximo por obstáculo

Passaram 31 testes Python, 29 testes Node, compilação TypeScript/Vite e Chrome
com WebSocket e sensores simulados. A decisão no backend considera qualquer
sensor acima de 50% com alvo máximo confirmado, pendente ou em transmissão,
incluindo curvas e marcha atrás. Exatamente 50% e alvos parciais não disparam;
amostras inválidas não atualizam a cache e amostras expiradas não disparam.

Foi ensaiada a chegada de sensores durante uma confirmação de marcha: cancela
a autorização, confirma `sd_stop` e não reaplica o ACK antigo. No navegador,
o comando vai a zero, o aviso permanece após confirmação de paragem e o pedal
mantido não rearma; um novo gesto inicia nova autorização. O desenho não tem
título nem legenda percentual. Capturas `obstacle-*.png` em
`/tmp/smartdrive-pedals-ui` mostram o aviso normal e em ecrã inteiro nativo e
expandido. Falta ensaio físico de escala, rádio, tempo e distância de paragem.

### Piscas no desenho e no Thymio

Passaram 41 testes Python, 31 testes Node e a compilação TypeScript/Vite. A
integração WebSocket simulada confirma pedido/ACK, Driver/HTTPS, saída da sessão
e separação da autorização de marcha. O ensaio Chrome confirma esquerda
(sensores 0/1/5), direita (3/4/6), animação, espera de confirmação, desligar,
troca de lado e mensagem de recusa. O sinal não pede marcha nem limpa a rampa
ao mudar durante aceleração; STOP desliga-o. Os botões e STOP permanecem
acessíveis em ecrã inteiro nativo/expandido. Capturas `blinkers-*.png` em
`/tmp/smartdrive-pedals-ui`.

Uma compilação Aseba local com alvo sintético aceitou a sintaxe do programa
(582 palavras, 66 variáveis alocadas). Falta compilar/carregar pelo TDM no
Thymio real e verificar LEDs, temporização, rádio, expiração após 1 s sem
renovação e convivência com condução e paragens. Não houve ligação física ou
movimento de motores nestes testes.

### Quatro piscas e Driver sem botão STOP

Passaram 42 testes Python, 32 testes Node, a compilação TypeScript/Vite e o
ensaio Chrome de pedais/piscas com WebSocket e sensores simulados. O Driver não
tem botão STOP nem a barra antiga. A paragem por obstáculo e as perdas de
entrada/ligação continuam a cancelar a rampa e impedir retoma do gesto anterior.

Ligar ambos os botões publica `both`/código 3; os sete sensores e o corpo do
desenho piscam. Desligar só um mantém o lado restante. O programa inclui todos
os LEDs controláveis (horizontal, chão, círculo, RGB, botões, RC, temperatura,
som), limpando as luzes adicionais ao cancelar ou expirar. LEDs de bateria,
carregamento e SD ficam fora da API. A compilação Aseba com alvo sintético
passou (746 palavras, 68 variáveis); carregamento e comportamento físico ainda
precisam de ensaio no Thymio real. Capturas `blinkers-*.png` em
`/tmp/smartdrive-pedals-ui`.

### Setas iguais e desenho independente dos piscas

Passaram 31 testes Node, compilação TypeScript/Vite e Chrome com WebSocket
simulado. As setas usam o mesmo SVG espelhado e têm dimensões visíveis iguais.
Só os botões piscam em âmbar após confirmação; o desenho deixou de animar os
sensores e o corpo. Com valores zero, todos os segmentos continuam vazios com
um ou ambos os piscas. Novas leituras continuam a preencher os patamares.
Verificados normal/ecrã inteiro, pedais e paragem automática. Não se alterou
o controlo físico ou Aseba nesta correção; a cor vermelha dos LEDs de proximidade
é fixa. A cor do ecrã usa `--turn-signal-color`, inicialmente `#ffbf00`.

### Buzina por microSD

O MP3 local foi convertido em P0.wav mono PCM unsigned 8 bits a 8000 Hz, com
110,06 s e cabeçalho WAV canónico. O utilizador confirmou que o colocou no cartão
e removeu os ficheiros locais. O teste do WAV passou antes da transferência e
fica omitido quando o ficheiro já não está no projeto.

Os testes Python/Node e o ensaio Chrome passaram com hardware simulado:
botão iniciar/parar, ACK pendente/confirmado, fim natural, cartão ausente,
ausência de autorização de motor, preservação da aceleração durante mensagens
de áudio e cancelamento por paragem automática. Botão acessível nos modos
normal, inteiro nativo e expandido; capturas `horn-*.png` em
`/tmp/smartdrive-pedals-ui`. A sintaxe Aseba compilou com alvo sintético
(927 palavras, 74 variáveis); build TypeScript/Vite concluído. Falta ensaio
físico de áudio, volume e rádio. Nenhum cartão foi formatado pelo agente.
