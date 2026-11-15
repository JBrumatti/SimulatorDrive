# Integração do Thymio Wireless pelo dongle

## Objetivo

Usar o Driver no telemóvel para conduzir um Thymio Wireless real a baixa velocidade, ligado ao PC pelo dongle USB e ao backend pelo Thymio Device Manager (TDM). Manter o controlo por inclinação nos dois sentidos de paisagem, a calibração do neutro e o STOP. Validar primeiro com as rodas levantadas. O ensaio de bancada pode ser feito com o Driver sozinho. Depois de armar no neutro, o Thymio avança devagar e faz curvas para a esquerda ou para a direita conforme a inclinação lateral. O vídeo tem um ensaio próprio. A deteção de obstáculos, a marcha atrás no modo físico e a condução em pista ficam para etapas posteriores. [Controlo simulado](03-controlo-simulado-inclinacao-stop.md) · [Vídeo WebRTC](03-video-webrtc.md) · [Plano de desenvolvimento](../plano.md#4-integração-física).

O teste anterior confirmou que as rodas responderam a um comando enviado pelo dongle e pararam com um temporizador local. Falta validar o avanço contínuo, as curvas por inclinação e a paragem quando a ligação falha.

## Arranque e acesso

- Manter `SMARTDRIVE_ROBOT_MODE=simulated` como valor por defeito. Selecionar explicitamente `thymio` para o ensaio físico e exigir `SMARTDRIVE_TDM_NODE_ID`. Confirmar o ID com `tdmclient list --tdmaddr=127.0.0.1` e o Thymio Suite aberto. Ligar o adaptador ao TDM em localhost e adquirir o controlo exclusivo do nó selecionado. [Cliente TDM da EPFL](https://github.com/epfl-mobots/tdm-python).
- No modo físico, permitir um único Driver com autorização sobre o Thymio, mesmo que existam várias sessões. Exigir HTTPS para aceitar pedidos de marcha pela rede. O identificador da sessão emparelha Driver e Camera. O acesso ao endereço HTTPS do ensaio físico tem de ficar reservado à equipa. [Arranque em modo físico](../ambiente.md#ensaio-físico-pelo-dongle).
- Começar com os dois alvos a zero. Só mostrar o robô como pronto após o TDM confirmar a seleção do nó e o programa local confirmar que está ativo, desarmado e com alvos a zero. Se faltar o nó, estiver ocupado ou o programa falhar, indicar a causa e bloquear a marcha física. Uma reconexão repete esta verificação e exige novo rearme manual.

## Comandos e confirmação

Reutilizar `arm`, `drive` e `stop` do WebSocket. O Driver calibra o neutro em qualquer um dos dois sentidos de paisagem e tem de voltar a essa posição para armar. O PC envia o identificador de marcha ao Driver e aguarda o primeiro `drive` válido antes de armar pelo dongle. As rodas ficam a zero até o Thymio confirmar que armou e aplicar o comando. O PC mantém o limite de 300 ms para o primeiro comando do Driver. O PC verifica o papel, a sessão, o `armId`, a sequência e a validade de cada comando.

Em modo físico, a velocidade base vem da configuração de bancada e a inclinação lateral determina a diferença entre as rodas. A inclinação para a frente ou para trás deixa a velocidade base igual. Baixar a borda direita abranda a roda direita e acelera a esquerda. Baixar a borda esquerda faz o inverso. Voltar ao neutro repõe o avanço em linha reta. O mesmo gesto faz a mesma curva nos dois sentidos de paisagem.

Para o primeiro ensaio, propor uma velocidade base de **40 unidades por roda** com um diferencial de até **20 unidades**. Com `steering` normalizado em `[-1, 1]`, o alvo esquerdo é `40 + 20 × steering` e o direito é `40 - 20 × steering`. Arredondar para inteiros. Os dois alvos mantêm-se entre 20 e 60 durante a marcha e passam a zero na paragem. Confirmar o sentido físico de cada roda e ajustar a velocidade base em bancada se 40 unidades não forem suficientes para obter avanço regular, respeitando o limite inicial de 60. [Interface dos motores](https://mobsya.github.io/aseba/thymio-api.html#motors).

O adaptador acompanha cada autorização física com um identificador de marcha e uma sequência próprios do canal TDM. O programa no robô aceita comandos apenas para a marcha que armou, com sequência crescente e ambos os alvos dentro do limite local. A confirmação do robô identifica o canal, a marcha e a sequência aplicadas. Cada carregamento do programa usa um novo identificador de canal para rejeitar eventos antigos após reconexão. Renovar os alvos a partir de comandos recentes do Driver, com um máximo de 10 novos comandos por segundo no dongle. Manter no máximo uma atualização de rodas em trânsito e apenas a mais recente à espera de envio. Enviar o mesmo evento até três vezes dentro de 180 ms. Na marcha, só retransmitir enquanto a autorização e o prazo do último comando do Driver continuarem válidos. O robô confirma duplicados da sequência atual sem renovar o temporizador local. Se a confirmação expirar, desarmar e descartar o comando pendente. Se o Thymio confirmar o STOP após uma falha de marcha, manter o canal desarmado. Se uma consulta em repouso falhar, bloquear o rearme até confirmar alvos a zero. Após duas consultas consecutivas sem resposta, religar. Na reconexão, esvaziar o estado de envio e verificar novamente as rodas a zero antes de aceitar pedidos de marcha.

A interface indica **Robô indisponível**, **Desarmado**, **A armar**, **Marcha armada**, **A parar** ou **Paragem confirmada**. Em modo físico, os alvos mostrados correspondem aos últimos valores confirmados pelo Thymio. Esses alvos representam a velocidade pedida. Se a ligação cair, mostrar **Paragem sem confirmação** e marcar os valores anteriores como indisponíveis até obter uma leitura nova. O registo da bancada deve permitir seguir o pedido do Driver, a confirmação do Thymio e o motivo da paragem.

## Paragem e rearme

- O STOP invalida imediatamente a autorização no PC, descarta alvos pendentes e envia paragem ao robô com prioridade sobre novos comandos de marcha. O PC tenta confirmar o mesmo `sd_stop` até 10 vezes, com cerca de 60 ms por tentativa e um prazo total de 600 ms. Durante a espera, a marcha fica desarmada e o rearme fica bloqueado. O Thymio zera os dois alvos e devolve o estado. Se esgotar as tentativas, a interface mostra **Paragem sem confirmação** até recuperar a ligação e confirmar os alvos a zero. O botão continua acessível durante a marcha.
- Manter no PC o prazo de **300 ms sem um comando válido**. No robô, propor também **300 ms** desde a última atualização válida aplicada, usando um temporizador local periódico. Medir o atraso até aos alvos zero e, separadamente, até à imobilização das rodas. A paragem local continua a funcionar se o dongle for removido, o TDM fechar ou o PC deixar de responder. [Temporizadores Aseba](https://mobsya.github.io/aseba/thymio-api.html#timers).
- STOP, perda de entrada ou do Driver, expiração e falha do TDM exigem nova autorização manual. Para rearmar, confirmar o Thymio disponível, a paragem confirmada e o celular no neutro. Comandos pendentes da marcha anterior não podem mover as rodas após uma paragem ou reconexão.

## Critérios de aceitação

| Dado | Quando | Então |
| --- | --- | --- |
| Thymio Suite aberto e dongle ligado | O backend inicia com o ID correto ou com um ID ausente, incorreto ou ocupado | Só o nó correto e disponível fica pronto. Nos outros casos, as rodas mantêm-se paradas e a interface indica a causa. |
| Rodas levantadas e Driver ligado | Calibra e arma no neutro em cada sentido de paisagem | Os alvos ficam a zero até à autorização confirmada e ao primeiro comando válido. Depois, o Thymio confirma alvos iguais de avanço lento. |
| Driver armado | Baixa a borda direita, volta ao neutro, baixa a esquerda e volta ao neutro | A roda do lado da curva abranda e a outra acelera. Ambas continuam no sentido de avanço. No neutro voltam à velocidade base. |
| Driver armado e inclinação lateral no neutro | Inclina apenas a borda superior para a frente ou para trás | Os dois alvos mantêm a velocidade base. |
| Rodas em marcha | O Driver toca em STOP e chega uma atualização atrasada | As rodas param, o robô confirma alvos a zero e a atualização anterior não as volta a mover. |
| Rodas em marcha | Fecha a app, interrompe os comandos, retira o dongle ou fecha o TDM | As rodas param em todos os casos. Nos cortes do canal TDM, o robô para pelo temporizador local. A interface só confirma a paragem após obter confirmação do robô. |
| Um Driver tem autorização física | Outro Driver ou uma Camera pede marcha, ou a ligação é restabelecida | A autorização continua exclusiva. Depois de uma falha, o robô regressa desarmado. |
| Modo simulado ativo | Executa os testes atuais sem o dongle | O controlo simulado, o STOP e o isolamento entre sessões continuam a funcionar. |

Automatizar as transições de autorização e falha com um adaptador de teste. Em bancada, registar o firmware, a velocidade base e o limite usados, o sentido de rotação de cada roda e os tempos de paragem observados. [Plano de validação](../validacao.md).
