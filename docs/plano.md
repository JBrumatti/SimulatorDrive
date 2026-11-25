# Plano de desenvolvimento

A aplicação inclui sessões, vídeo WebRTC, vistas em ecrã inteiro e controlo de um Thymio Wireless pelo dongle. Os critérios abaixo incluem os ensaios e as proteções que ainda faltam validar ou implementar. [Guia de execução](ambiente.md).

## 1. Sessão e modos

Emparelhar os papéis Driver e Camera pelo WebSocket e apresentar o estado da sessão nas duas vistas.

**Concluído quando** duas janelas no mesmo computador escolhem papéis distintos na mesma sessão, veem o estado de ligação e libertam o papel ao sair. Uma sessão diferente permanece independente.

## 2. Controlo por inclinação e STOP

Usar a leitura dos sensores em paisagem, a posição neutra fixa com o telemóvel de pé em paisagem e o ecrã virado para quem conduz, a zona morta e a normalização. Comandar o avanço, a marcha atrás e a direção do Thymio pelo mesmo protocolo.

**Concluído quando** a inclinação muda o sentido e os alvos das rodas, o neutro mantém as rodas paradas e STOP ou perda do Driver põem ambas as rodas a zero e exigem nova autorização.

## 3. Vídeo nos dois telemóveis

Usar o HTTPS do ngrok, com acesso reservado à equipa, para testar captura, sinalização, negociação WebRTC e reprodução inline. Testar com o iPhone 16 Pro em Camera. Confirmar no Driver a chegada de fotogramas e o ecrã inteiro. A paragem automática por perda de vídeo continua por implementar.

**Concluído quando** o Driver vê a imagem da câmara traseira, consegue comandar o Thymio e perde a autorização de marcha se a imagem congelar ou a Camera sair.

## 4. Integração física

Identificar o nó pelo TDM e ensaiar o adaptador em `robot/thymio.py` e o temporizador local do programa Aseba. Ajustar limites, direções e a renovação de comandos com as rodas levantadas. Implementar e validar a proteção por proximidade antes de avançar para a pista.

**Concluído quando** inclinação, STOP, perda do Driver, interrupção do dongle e obstáculo passam os ensaios de bancada. Depois, confirmar condução a baixa velocidade numa pista fechada.

## 5. Alertas de trânsito

A Camera já analisa localmente o vídeo com MediaPipe e EfficientDet-Lite0 INT8. Duas deteções consecutivas da classe `stop sign` com pontuação mínima de 0,60 ativam o aviso na Camera e no Driver; duas análises negativas limpam-no. O backend conserva o estado por sessão e encaminha-o pelo WebSocket. O aviso funciona em ecrã inteiro e é informativo. [Protocolo da deteção](protocolo.md#deteção-de-sinais-stop).

Validar o sinal impresso e o desempenho nos telemóveis antes de ampliar a deteção a semáforos e passadeiras. O envio de JPEGs para uma futura análise no backend continua previsto.

**Concluído quando** o Driver recebe o alerta na pista, a análise não interrompe o vídeo e o ensaio regista deteções e falsos alertas.

## 6. Ensaio e demonstração

Medir controlo, vídeo e STOP com o equipamento final. Executar o [plano de validação](validacao.md) e guardar os resultados com o modelo dos telemóveis, condições de rede e resolução de vídeo.
