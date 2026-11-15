# Plano de validação

Preparar o modo simulado, o FastAPI e o endereço HTTPS segundo o [guia de execução](ambiente.md). Para ensaios físicos, seguir a preparação específica do dongle e de acesso ao robô.

## Funcionalidades atuais

| Ensaio | Resultado esperado |
| --- | --- |
| Dois papéis na mesma sessão | Driver e Camera veem o emparelhamento. Um segundo Driver é rejeitado. Sessões diferentes ficam isoladas. |
| Comandos simulados | Neutro dá zero. Avanço, marcha atrás e viragem produzem os alvos esperados. A saturação preserva a proporção entre rodas. |
| STOP e comandos atrasados | Os alvos vão a zero e um comando de uma autorização anterior não volta a mover as rodas. |
| Driver desligado ou sem novos comandos | Ambos os motores param. Voltar a ligar exige rearmar. |
| Vídeo interrompido ou congelado | O Driver assinala a perda de imagem. |
| Ecrã inteiro | A Camera mantém a pré-visualização. No Driver em paisagem, vídeo, STOP e saída ficam acessíveis. |
| Falha do backend ou do dongle | O temporizador local do Thymio para os motores. Fazer primeiro com rodas levantadas. |
| Permissões no Safari | A app mostra o erro quando o acesso é recusado e permite tentar de novo. Ao fechar a Camera, a captura termina. |

## Painel no PC

Arrancar o servidor nas portas padrão e apontar o ngrok a `127.0.0.1:8765` em modo simulado. Abrir o painel em `127.0.0.1:8766`. Para repetir com o robô real, seguir as condições do ensaio físico no [guia de execução](ambiente.md#ensaio-físico-pelo-dongle).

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
- Validar a deteção do sinal STOP sob várias distâncias, ângulos e condições de luz. Incluir objetos vermelhos como casos negativos.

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

Com a câmara montada, verificar a estabilidade do suporte e a bateria. Abrir o mesmo URL nos dois telemóveis, ligar Camera e Driver à sessão, confirmar o vídeo, calibrar e armar. Depois de validar os ensaios de bancada, percorrer a pista a baixa velocidade, parar pelo botão e repetir um ensaio de perda de ligação. Incluir o alerta STOP quando a deteção estiver implementada.
