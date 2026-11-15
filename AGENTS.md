# Instruções para trabalhar no SimulatorDrive

Segue o processo **spec-driven development** para cada pedido de desenvolvimento, incluindo funcionalidades e correções. Ajusta o detalhe à dimensão da mudança. Um pedido apenas de documentação pode ser concluído sem alterar a aplicação.

1. **Especificar.** Lê o código e os documentos relevantes. Regista o comportamento atual, o objetivo, o âmbito, os requisitos observáveis, os casos de falha e os critérios de aceitação. Distingue as decisões propostas das dúvidas que precisam de resposta.
2. **Planear.** Guarda a proposta em `docs/specs/` ou atualiza o plano específico já existente em `docs/`. Liga cada requisito a uma tarefa e a uma forma de validação. Divide o trabalho em threads numeradas, com dependências, entregáveis e critérios de conclusão. Nas mudanças pequenas, uma única thread basta.
3. **Rever antes de desenvolver.** Entrega a especificação e o plano para leitura, assinala as decisões em aberto e espera pela autorização explícita do utilizador para implementar o âmbito proposto. Antes dessa autorização, podes investigar em modo de leitura e escrever os documentos de planeamento. A aprovação do plano autoriza as threads descritas; se o âmbito, o comportamento acordado ou os critérios de aceitação mudarem de forma material, atualiza a proposta e pede aprovação para essa mudança.
4. **Implementar em sequência.** Executa as threads pela ordem aprovada. Valida cada thread antes de iniciar a seguinte. Regista o que mudou, os resultados obtidos e os bloqueios; avisa o utilizador se um teste obrigatório ficar pendente.
5. **Verificar e entregar.** Confirma os critérios aprovados com testes proporcionais à mudança. Separa os resultados automatizados dos ensaios manuais feitos ou pendentes. Entrega os ficheiros alterados, as evidências e as limitações que afetem a aceitação.

Nos documentos de planeamento, usa esta estrutura: **estado da proposta → contexto e âmbito → requisitos e aceitação → plano e threads → validação prevista**. Consulta o [plano de desenvolvimento](docs/plano.md) para o contexto geral. Os planos de trabalho podem ser guardados na pasta local `docs/specs/`.

Durante o trabalho, comunica em português e dá atualizações quando houver progresso, uma decisão ou um bloqueio. Se ainda estiveres a trabalhar, não deixes passar mais de um minuto sem uma atualização. Para ensaios com o Thymio, segue as condições do [guia de execução](docs/ambiente.md#ensaio-físico-pelo-dongle) e regista separadamente o que foi verificado em simulação e no robô real.
