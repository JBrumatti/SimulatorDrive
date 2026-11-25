# Plano de validação

Preparar o Thymio Wireless, o dongle, o FastAPI e o endereço HTTPS reservado à equipa. Levantar as rodas antes de armar no ensaio de bancada. [Guia de execução](ambiente.md#ensaio-físico-pelo-dongle).

## Funcionalidades atuais

| Ensaio | Resultado esperado |
| --- | --- |
| Dois papéis na mesma sessão | Driver e Camera veem o emparelhamento. Um segundo Driver é rejeitado. Sessões diferentes ficam isoladas. |
| Disponibilidade do Thymio | Sem ID configurado, o servidor recusa o arranque. Com ID e sem ligação ao robô, o Driver e o painel indicam indisponibilidade, mostram alvos desconhecidos e bloqueiam a marcha. |
| Marcha por inclinação | Em ambas as orientações de paisagem, armar no neutro mantém `0 / 0`. Afastar e aproximar a borda superior geram alvos positivos e negativos. Durante a marcha, inclinar para um lado abranda a roda desse lado. Registar quando cada roda começa a rodar em cada sentido. |
| Base configurada a 200 | Com as rodas levantadas, aumentar a inclinação até obter `200 / 200` em avanço e `-200 / -200` em marcha atrás. Testar a inclinação lateral em ambos os sentidos e confirmar que a magnitude de cada alvo nunca passa de 200. |
| Neutro e inversão | Voltar ao neutro confirma `0 / 0` e mantém a autorização. Inclinar só para o lado continua a pedir zero. Ao inverter, os alvos passam por zero confirmado antes de mudar de sinal. |
| STOP e comandos atrasados | Os alvos vão a zero e um comando de uma autorização anterior não volta a mover as rodas. |
| Driver desligado, sensores indisponíveis ou ecrã rodado | Ambos os motores param. É necessário voltar ao neutro e rearmar. O neutro corresponde ao telemóvel de pé em paisagem, com o ecrã virado para quem conduz. |
| Vídeo interrompido ou congelado | O Driver assinala a perda de imagem. |
| Ecrã inteiro | A Camera mantém a pré-visualização. No Driver em paisagem, vídeo, STOP e saída ficam acessíveis. |
| Aviso de sinal STOP | A Camera e o Driver da mesma sessão mostram **Sinal STOP detetado** após confirmação em dois fotogramas. O aviso aparece também em ecrã inteiro, mantendo STOP e saída acessíveis. Duas análises negativas ou o fim da captura limpam o aviso. |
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
| Inclinação → movimento | Abaixo de 100 ms | Filmar de fora a inclinação e a primeira rotação da roda no mesmo enquadramento. |
| Câmara → ecrã do Driver | Abaixo de 150 ms | Apontar a Camera para um cronómetro e filmar o cronómetro e a sua imagem no Driver no mesmo enquadramento. |
| Ausência de comandos | Watchdog de 300 ms | Cortar os comandos durante a marcha. Medir o tempo até ao alvo zero e, separadamente, até à imobilização. Repetir com corte do dongle. |
| Botão STOP → imobilização | Registar a medição | Filmar o toque e o fim do movimento no mesmo enquadramento. |

Registar a mediana e o percentil 95 com pelo menos 20 amostras por condição, junto com a taxa de fotogramas da gravação de medição. Repetir com a análise de imagem quando estiver disponível.

## Demonstração

Com a câmara montada, verificar a estabilidade do suporte e a bateria. Abrir o mesmo URL nos dois telemóveis, ligar Camera e Driver à sessão, confirmar o vídeo e armar com o telemóvel de pé em paisagem, com o ecrã virado para ti. Depois de validar os ensaios de bancada, percorrer a pista a baixa velocidade, parar pelo botão e repetir um ensaio de perda de ligação. Incluir o alerta STOP quando a deteção estiver implementada.
