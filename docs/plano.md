# Plano de desenvolvimento

A aplicação atual já inclui sessões, controlo simulado, vídeo WebRTC, vistas em ecrã inteiro e integração física pelo dongle. Os critérios abaixo incluem os ensaios e as proteções que ainda faltam validar ou implementar. [Guia de execução](ambiente.md).

## 1. Sessão e modos

Implementar `main.py`, `health.py`, `session/manager.py` e o WebSocket. No frontend, ligar `App.tsx`, `Home.tsx` e as vistas Driver e Camera. Começar com o modo simulado e os dois papéis.

**Concluído quando** duas janelas no mesmo computador escolhem papéis distintos na mesma sessão, veem o estado de ligação e libertam o papel ao sair. Uma sessão diferente permanece independente.

## 2. Controlo simulado e STOP

Implementar o protocolo de marcha, o cálculo das rodas, o adaptador simulado e o watchdog. Usar controlos manuais temporários para inspecionar os alvos das rodas. Introduzir a leitura dos sensores a partir de um botão, calibração da posição neutra, zona morta e normalização.

**Concluído quando** movimento e direção alteram os alvos simulados e STOP ou perda do Driver põem ambas as rodas a zero. O reinício da marcha exige nova autorização.

## 3. Vídeo nos dois telemóveis

Usar o HTTPS do ngrok para testar captura, sinalização, negociação WebRTC e reprodução inline. Testar com o iPhone 16 Pro em Camera. Confirmar no Driver a chegada de fotogramas, o ecrã inteiro, a calibração e a condução por inclinação em modo simulado. A paragem automática por perda de vídeo continua por implementar.

**Concluído quando** o Driver vê a imagem da câmara traseira, consegue comandar o simulador e perde a autorização de marcha se a imagem congelar ou a Camera sair.

## 4. Integração física

Identificar o nó pelo TDM e ensaiar o adaptador em `robot/thymio.py` e o temporizador local do programa Aseba. Ajustar limites, direções e a renovação de comandos com as rodas levantadas. Implementar e validar a proteção por proximidade antes de avançar para a pista.

**Concluído quando** inclinação, STOP, perda do Driver, interrupção do dongle e obstáculo passam os ensaios de bancada. Depois, confirmar condução a baixa velocidade numa pista fechada.

## 5. Alertas de trânsito

Implementar a amostragem da Camera, a rota em `api/frames.py` e a receção dos JPEGs, seguida do detetor de STOP em OpenCV. Introduzir confirmação em vários frames e supressão temporária de alertas repetidos. Semáforos e passadeiras podem ser acrescentados após validar o primeiro detetor.

**Concluído quando** o Driver recebe o alerta na pista, a análise não interrompe o vídeo e o ensaio regista deteções e falsos alertas.

## 6. Ensaio e demonstração

Medir controlo, vídeo e STOP com o equipamento final. Executar o [plano de validação](validacao.md) e guardar os resultados com o modelo dos telemóveis, condições de rede e resolução de vídeo.
