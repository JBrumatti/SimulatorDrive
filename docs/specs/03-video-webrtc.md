# Etapa 3 — Vídeo da câmara por WebRTC

## Objetivo e âmbito

Ver em direto a câmara traseira do iPhone 16 Pro no navegador do PC. O iPhone entra como **Camera** e o PC entra como **Driver**, com o mesmo identificador de sessão. Depois, repetir o ensaio com um segundo telemóvel como Driver e confirmar que o FastAPI recebe as leituras do giroscópio enquanto o vídeo está ativo.

O vídeo segue diretamente da Camera para o Driver por WebRTC. O FastAPI encaminha a sinalização no WebSocket existente. Os ensaios decorrem em modo simulado, com as rodas a zero. A amostragem JPEG para OpenCV, os comandos de marcha e a integração física ficam para as respetivas etapas. [Plano do projeto](../plano.md) · [Protocolo](../protocolo.md#sinalização-webrtc)

## 1. Captar vídeo na Camera

- Em `frontend/src/pages/CameraMode.tsx`, mostrar **Ativar câmara** depois de entrar na sessão. No clique, pedir `getUserMedia` com vídeo, preferência pela câmara traseira (`facingMode: "environment"`) e áudio desativado. Usar 1280 × 720 e 30 FPS como valores desejados e aceitar a configuração suportada pelo aparelho.
- Mostrar uma pré-visualização local com `muted` e `playsInline`. A captura pode começar antes de o Driver entrar. Nesse caso, mostrar **À espera do Driver**. Mostrar mensagens distintas para falta de HTTPS, permissão recusada e câmara indisponível. Permitir nova tentativa.
- **Desativar câmara**, **Sair da sessão**, fim da pista de vídeo ou fecho da ligação ao servidor devem parar as pistas locais, limpar a pré-visualização e fechar o peer WebRTC. Se a permissão for concedida depois de sair da sessão, parar de imediato as pistas devolvidas. Ao perder apenas o Driver, manter a pré-visualização e aguardar nova entrada.

## 2. Sinalizar pelo WebSocket da sessão

Usar `WS /api/ws/{sessionId}/{role}`. Atualizar os contratos em `frontend/src/services/protocol.ts` e `backend/app/api/protocol.py`. Em `backend/app/api/websocket.py`, encaminhar a sinalização através do gestor de sessões para a fila do outro participante da mesma sessão.

| Tipo | Origem → destino | Campos e efeito |
| --- | --- | --- |
| `camera-status` | Camera → FastAPI | `streaming` booleano. Atualiza `cameraStreaming` no próximo `status` enviado aos participantes. |
| `offer` | Camera → Driver | `pairId` e `sdp`. Inicia a negociação de vídeo. |
| `answer` | Driver → Camera | `pairId` e `sdp`. Responde à oferta. |
| `ice-candidate` | Camera ↔ Driver | `pairId` e `candidate`, com a string `candidate` e pelo menos um localizador válido entre `sdpMid` e `sdpMLineIndex`. Aceitar `usernameFragment` opcional. |
| `status` | FastAPI → ambos | Mantém os campos atuais. `cameraStreaming` indica captura local ativa e `pairId` identifica a negociação disponível quando os dois papéis estão ligados. |

- Obter o papel e a sessão da ligação. Validar o tipo, os campos e a direção das mensagens. Manter `invalid-message` para mensagens malformadas e `forbidden-message` para mensagens enviadas pelo papel errado, com fecho `1008`.
- Manter o limite de 1024 caracteres do `motion-sample`. Para `offer` e `answer`, usar um limite inicial de 64 KiB por mensagem JSON. Para `ice-candidate`, usar 4 KiB. Conservar o limite de 1024 caracteres para `camera-status`.
- Atribuir um `pairId` quando ambos os papéis estão ligados. Invalidá-lo quando um participante sai. Se a Camera parar a captura com ambos ainda ligados, publicar `cameraStreaming: false` e um novo `pairId`. Ao sair a Camera, repor também `cameraStreaming` a `false`.
- Encaminhar a sinalização válida apenas quando a captura está ativa e o `pairId` corresponde à sessão atual. Ignorar mensagens válidas atrasadas de uma negociação anterior ou recebidas depois de o destinatário sair. Continuar a aceitar `motion-sample` do Driver sozinho ou com a Camera ligada.

## 3. Negociar e reproduzir o vídeo

- Em `frontend/src/services/webrtc.ts`, criar um `RTCPeerConnection` por negociação. A Camera anuncia primeiro `camera-status` ativo e, quando recebe um `status` com captura ativa e `pairId`, adiciona a pista de vídeo e cria a oferta. O Driver aplica a oferta e envia a resposta. Guardar os candidatos ICE que cheguem antes da descrição remota e aplicá-los depois de a definir.
- Em `frontend/src/components/VideoPanel.tsx`, associar a pista recebida ao `<video>` e reproduzir com `playsInline` e `muted`. Se a reprodução automática for bloqueada, mostrar **Reproduzir vídeo**. Integrar o painel em `DriverMode.tsx`, junto dos controlos do giroscópio.
- Mostrar **Nenhuma câmara ligada** quando a Camera sai, **À espera da imagem** enquanto a captura está desativada e **A ligar vídeo** durante a negociação e espera pelo primeiro fotograma. Mostrar **Vídeo em direto** durante a reprodução e **Vídeo indisponível** quando houver falha na ligação ou se passarem dois segundos sem novos fotogramas após o início da reprodução. Os dois segundos servem para o estado visual.
- Fechar o peer anterior, limpar o vídeo e descartar candidatos pendentes ao mudar de `pairId`, sair da sessão ou perder o WebSocket. Se o peer falhar com o WebSocket ainda ativo, mostrar a falha e recuperar desativando e reativando a captura. Se o WebSocket fechar, voltar a entrar na sessão para negociar de novo.

## 4. Ensaio em bancada

1. Compilar o frontend, arrancar o FastAPI e abrir o túnel ngrok. Para o primeiro ensaio, ligar o computador e o telemóvel à mesma rede Wi-Fi. [Acesso nos telemóveis com ngrok](../ambiente.md#acesso-nos-telemóveis-com-ngrok).
2. No iPhone, entrar como **Camera** na sessão `teste-video`, tocar em **Ativar câmara** e aceitar a permissão. No PC, abrir a mesma app, entrar como **Driver** em `teste-video` e confirmar o vídeo em direto. Repetir com o Driver a entrar primeiro.
3. Sair do papel Driver no PC e entrar com o segundo telemóvel. Confirmar a imagem, abrir **Diagnóstico do giroscópio** e ativar o giroscópio no Driver. Rodar o telemóvel e verificar que os valores no terminal do FastAPI continuam a atualizar-se durante a reprodução.
4. Abrir **Ecrã inteiro** em cada modo e confirmar que o vídeo continua ativo ao sair da vista. No Driver, repetir com o telemóvel na horizontal e verificar **STOP** e **Sair do ecrã inteiro**.

O túnel ngrok serve a app e o WebSocket. Se ambos entram na sessão e a negociação ICE falha, verificar se a rede permite a ligação direta entre os dispositivos. O build pode usar `VITE_SMARTDRIVE_STUN_URL` para configurar um servidor STUN. [Configuração](../ambiente.md#configuração).

## Aceitação

| Ensaio | Resultado esperado |
| --- | --- |
| Câmara traseira do iPhone → PC | A pré-visualização e o Driver mostram a mesma cena em movimento. Funciona com qualquer ordem de entrada. |
| Permissão recusada ou câmara indisponível | A Camera apresenta o erro e permite tentar novamente. O Driver fica à espera de vídeo. |
| Camera desativa e reativa a captura | O Driver perde o vídeo e volta a recebê-lo na mesma sessão, sem recarregar a página. |
| Driver sai e volta a entrar | A Camera mantém a pré-visualização e o Driver recebe vídeo após a nova negociação. |
| Camera sai, perde a ligação ou o vídeo congela | O Driver indica que o vídeo ficou indisponível. A entrada de uma nova Camera na sessão permite recuperar a imagem. |
| Mensagem de uma negociação anterior, papel indevido ou sessão diferente | A mensagem antiga é ignorada, o tipo enviado pelo papel indevido é rejeitado e a sinalização fica confinada à sessão de origem. |
| Dois telemóveis com vídeo e giroscópio | O Driver vê o vídeo e recebe confirmação de que o PC recebeu leituras enquanto o aparelho roda. |

Automatizar no backend o encaminhamento, o isolamento de sessões, a validação por papel e o descarte de mensagens antigas. Correr os testes existentes do WebSocket, compilar o frontend e executar o ensaio no iPhone real antes de considerar a etapa concluída.
