# Plano do painel do servidor

O painel dá a quem está no computador uma vista das ligações, do estado do Thymio e do log de bancada. A branch de trabalho é `feat/painel-servidor`. As threads abaixo são sequenciais. Cada uma termina com a sua validação antes de começar a seguinte.

## Thread 1 — Backend e acesso local

Arrancar a aplicação dos telemóveis e o painel em dois listeners no mesmo processo. Partilhar o estado em memória do FastAPI. Usar `127.0.0.1:8765` para o ngrok e `127.0.0.1:8766` para o painel de leitura do computador.

**Conclusão** — Confirmar que a API do painel responde em 8766, que a porta 8765 serve a aplicação dos telemóveis e que os caminhos e dados do painel ficam inacessíveis pela porta do túnel.

## Thread 2 — Ligações e telemetria

Mostrar os papéis ligados por sessão, a captura da Camera, o estado do vídeo observado pelo Driver, a última amostra de giroscópio, a marcha e os alvos das rodas. Obter a fase e o último estado confirmado do Thymio no controlador físico. Identificar o modo simulado e a ausência de amostras.

**Conclusão** — Verificar ligações e saídas, início e perda de vídeo, leitura de giroscópio e STOP em modo simulado. Verificar os estados físicos com dados do controlador ou do adaptador de teste.

## Thread 3 — Log de bancada

Ler as últimas 30 linhas de `certs/thymio-bancada.log` e acompanhar o caminho do ficheiro. Mostrar um estado próprio quando o ficheiro ainda não existe ou não pode ser lido.

**Conclusão** — Verificar um ficheiro com mais de 30 linhas, novas entradas, truncagem, substituição e recuperação após ausência.

## Thread 4 — Ecrã e ensaio integrado

Reunir o estado do servidor, do Thymio, das sessões e do log num ecrã de leitura no PC. Mostrar quando o último estado foi atualizado e sinalizar uma interrupção na ligação ao painel. Adicionar pausa na atualização visual do log para facilitar a leitura.

**Conclusão** — Abrir o painel no navegador com Driver e Camera ligados, verificar as atualizações e documentar o arranque com ngrok e o log de bancada.
