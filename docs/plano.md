# Plano de desenvolvimento

A aplicação inclui sessões, vídeo WebRTC, vistas em ecrã inteiro e controlo de um Thymio Wireless pelo dongle. Os critérios abaixo incluem os ensaios e as proteções que ainda faltam validar ou implementar. [Guia de execução](ambiente.md).

## 1. Sessão e modos

Emparelhar os papéis Driver e Camera pelo WebSocket e apresentar o estado da sessão nas duas vistas.

**Concluído quando** duas janelas no mesmo computador escolhem papéis distintos na mesma sessão, veem o estado de ligação e libertam o papel ao sair. Uma sessão diferente permanece independente.

## 2. Pedais progressivos, direção e paragens automáticas

Usar pedais para controlar progressivamente o avanço e a marcha atrás, sem seletor: acelerador para avanço e travão para recuar a partir de zero confirmado, exigindo novo gesto após travar no sentido oposto. A inclinação lateral em paisagem comanda apenas a direção: o arranque é permitido em qualquer ângulo e não exige recentragem depois de parar. O comando varia linearmente de 0° a 70°, sem zona morta de 5°. A roda interior abranda progressivamente até zero para apertar a curva, com comando máximo a 70° e o mesmo raio mínimo de curva. Acelerar do zero ao máximo em 3 s, abrandar ao largar em 2 s e travar em 0,5 s. O primeiro gesto num pedal pede automaticamente autorização, sem botão de armar; só acelera após confirmação enquanto continuar premido. Preservar sequência e paragens automáticas. O botão STOP foi retirado do Driver; os dois piscas são independentes e ambos ligados ativam todos os LEDs controláveis.

**Concluído quando** os pedais controlam a rampa, a inclinação longitudinal não acelera, a direção lateral funciona nas duas orientações de paisagem, a troca de sentido exige um novo gesto com rampa e alvos confirmados a zero e uma paragem por obstáculo ou perda do Driver põe ambas as rodas a zero e exigem nova autorização.

## 3. Vídeo nos dois telemóveis

Usar o HTTPS do ngrok, com acesso reservado à equipa, para testar captura, sinalização, negociação WebRTC e reprodução inline. Testar com o iPhone 16 Pro em Camera. Confirmar no Driver a chegada de fotogramas e o ecrã inteiro. A paragem automática por perda de vídeo continua por implementar.

**Concluído quando** o Driver vê a imagem da câmara traseira, consegue comandar o Thymio e perde a autorização de marcha se a imagem congelar ou a Camera sair.

## 4. Integração física

Identificar o nó pelo TDM e ensaiar o adaptador em `robot/thymio.py` e o temporizador local do programa Aseba. Ajustar limites, direções e a renovação de comandos com as rodas levantadas. A paragem por proximidade está implementada no backend para alvos máximos e qualquer sensor acima de 50%; falta validar no equipamento a escala, a transmissão e a distância de paragem antes de avançar para a pista.

**Concluído quando** pedais, direção, travagem, perda do Driver, interrupção do dongle e obstáculo passam os ensaios de bancada. Depois, confirmar condução a baixa velocidade numa pista fechada.

## 5. Alertas de trânsito

A Camera já analisa localmente o vídeo com MediaPipe e EfficientDet-Lite0 INT8. Duas deteções consecutivas da classe `stop sign` com pontuação mínima de 0,60 ativam o aviso na Camera e no Driver; duas análises negativas limpam-no. O backend conserva o estado por sessão e encaminha-o pelo WebSocket. O aviso funciona em ecrã inteiro e é informativo. [Protocolo da deteção](protocolo.md#deteção-de-sinais-stop).

Validar o sinal impresso e o desempenho nos telemóveis antes de ampliar a deteção a semáforos e passadeiras. O envio de JPEGs para uma futura análise no backend continua previsto.

**Concluído quando** o Driver recebe o alerta na pista, a análise não interrompe o vídeo e o ensaio regista deteções e falsos alertas.

## 6. Ensaio e demonstração

Medir controlo, vídeo e paragem automática com o equipamento final. Executar o [plano de validação](validacao.md) e guardar os resultados com o modelo dos telemóveis, condições de rede e resolução de vídeo.
