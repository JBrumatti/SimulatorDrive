# Etapa 1 — Sessão por WebSocket

## Objetivo e âmbito

Emparelhar um Driver e uma Camera em duas janelas do mesmo computador. Cada janela escolhe um identificador de sessão e um papel e vê o seu estado de ligação e a presença do outro papel. O backend gere as sessões em memória e apresenta o modo `simulated` com as rodas a zero.

Sensores, vídeo, WebRTC, comandos de marcha, STOP, visão computacional e integração com o Thymio ficam para as etapas seguintes. [README](../../README.md), [etapa 1 do plano](../plano.md#1-sessão-e-modos).

## Contrato

O navegador liga-se à origem da página em `/api/ws/{sessionId}/{role}`, usando `ws://` em localhost e `wss://` com o URL HTTPS do ngrok. O FastAPI serve a página e a API na mesma porta. [Ligações do protocolo](../protocolo.md#ligações).

- `sessionId` tem entre 1 e 32 caracteres ASCII. Começa por letra minúscula ou algarismo e pode conter também hífens nas posições seguintes.
- `role` é `driver` ou `camera`. Cada sessão admite uma ligação de cada papel. Qualquer um pode entrar primeiro e a primeira entrada cria a sessão.
- A cada entrada aceite ou saída, o servidor envia um `status` atualizado aos participantes ligados à sessão. A saída liberta o papel e o servidor remove a sessão quando fica vazia.
- Se o papel já estiver ocupado, o servidor envia um `error` com `code` igual a `role-in-use` e fecha a ligação que tentou entrar. O emparelhamento existente continua ativo.

Exemplo de `status` com ambos os papéis ligados. [Comandos e estado no protocolo](../protocolo.md#comandos-e-estado).

```json
{
  "type": "status",
  "driverConnected": true,
  "cameraConnected": true,
  "cameraStreaming": false,
  "pairId": "5f6d7345b4924536a83a489b4a676127",
  "robot": { "mode": "simulated", "left": 0, "right": 0, "stopReason": null }
}
```

Exemplo de `error` ao tentar ocupar um papel já ligado.

```json
{ "type": "error", "code": "role-in-use" }
```

### Decisões para esta etapa

- `GET /api/health` devolve `200 OK` com `{"status":"ok","robotMode":"simulated"}`.
- O servidor atribui um `pairId` opaco quando os dois papéis ficam ligados. Com um só papel, `pairId` vale `null`. Uma nova combinação de ligações recebe um novo identificador.
- O estado inicial do robô usa `stopReason: null`. O campo `cameraStreaming` vale `false` e `armId` é omitido porque a marcha está desarmada.
- O formulário valida o identificador tal como escrito. Num pedido que chega à rota WebSocket com um identificador ou papel inválido, o servidor envia `invalid-session-id` ou `invalid-role`, respetivamente. Para enviar este erro ou `role-in-use`, conclui o handshake, envia o `error` e fecha com o código WebSocket `1008`.
- O cliente recebe estado e erros nesta etapa. Se enviar um frame de dados, recebe `forbidden-message` e a ligação fecha com `1008`.
- A interface considera a entrada concluída ao receber o primeiro `status`. Se a ligação fechar inesperadamente, a interface avisa que a ligação foi interrompida. O botão **Sair da sessão** volta ao ecrã inicial para nova entrada manual.

## Cenários de aceitação

### Entrada em qualquer ordem

- **Dado** um identificador de sessão livre.
- **Quando** um dos papéis entra e o outro se junta com o mesmo identificador.
- **Então** o primeiro começa por ver o outro papel desligado e, depois da segunda entrada, ambas as janelas veem o outro papel ligado. As duas recebem o mesmo `pairId`. Repetir com Driver e com Camera a entrar primeiro.

### Papel ocupado

- **Dado** que o Driver e a Camera estão ligados na mesma sessão.
- **Quando** outra janela tenta entrar nessa sessão como Driver.
- **Então** a nova janela recebe `role-in-use`, a ligação fecha e os dois participantes originais continuam ligados com o mesmo `pairId`.

### Isolamento entre sessões

- **Dado** um Driver ligado sozinho à sessão `pista-a`.
- **Quando** uma Camera e outro Driver entram na sessão `pista-b`.
- **Então** os dois papéis de `pista-b` veem-se ligados e o Driver de `pista-a` continua a ver a sua Camera desligada. Cada sessão admite o seu próprio Driver.

### Saída e nova entrada

- **Dado** um Driver e uma Camera emparelhados.
- **Quando** a Camera sai pelo botão **Sair da sessão** ou fecha a janela e depois outra janela entra como Camera na mesma sessão.
- **Então** o Driver vê primeiro a Camera desligada e `pairId` passa a `null`. A nova Camera ocupa o papel libertado e as duas janelas veem o outro papel ligado com um novo `pairId`. Quando o último participante sair, uma entrada com o mesmo identificador volta a criar uma sessão com um só papel.

### Identificador inválido

- **Dado** o formulário inicial.
- **Quando** se tenta entrar com um identificador como `Pista 1`.
- **Então** o formulário indica o formato válido e um pedido direto à rota com esse identificador recebe `invalid-session-id`.

### Ligação interrompida

- **Dado** que uma janela já está ligada.
- **Quando** perde a ligação ao backend.
- **Então** a janela passa a indicar que a ligação foi interrompida e permite voltar ao ecrã inicial.
