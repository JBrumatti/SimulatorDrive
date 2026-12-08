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

A Camera usa MediaPipe com EfficientDet-Lite0 INT8 para STOP e avisos genéricos de semáforo, com limiar de 0,40. Um modelo próprio localiza o semáforo impresso pequeno e lê a cor, com limiar de 0,94. O vermelho confirmado na zona de travagem para o avanço até à confirmação de verde. A placa azul H7 usa um modelo próprio com limiar de 0,56. Os avisos ficam sobrepostos no canto superior esquerdo e o backend limpa resultados sem atualização durante dois segundos. [Funcionamento e validação](reconhecimento.md).

A eficácia com os sinais e os telemóveis reais e a distância de paragem antes da linha aguardam ensaio na pista. A avaliação futura do condutor requer detetar o cruzamento da linha e associá-lo ao estado do semáforo nesse instante.

**Concluído quando** o Driver recebe o alerta na pista, a análise não interrompe o vídeo e o ensaio regista deteções e falsos alertas.

## 6. Ensaio e demonstração

Observar controlo, vídeo e avisos com o equipamento final. A pasta de testes automatizados, as dependências exclusivas e o plano de testes foram retirados a pedido do utilizador. O build continua disponível para gerar a aplicação.
