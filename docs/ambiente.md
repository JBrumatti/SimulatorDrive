# Guia de execução

## Preparação

Usa Python 3.10 ou superior e Node.js 22.12 ou superior com npm. Para abrir a aplicação nos telemóveis, instala o agente ngrok e associa-o à tua conta. O token fica na configuração local do agente. [Instalação e autenticação do ngrok](https://ngrok.com/docs/gateway/endpoints/agent-cli-quickstart).

```bash
ngrok config add-authtoken O_TEU_TOKEN
```

Na raiz do projeto, cria o ambiente virtual e instala as dependências.

**Linux e macOS**

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
```

**Windows PowerShell**

```powershell
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
```

Em qualquer sistema, instala as dependências do frontend e gera `frontend/dist`.

```bash
npm --prefix frontend ci
npm --prefix frontend run build
```

O Vite gera os ficheiros do frontend durante a compilação. Em execução, o FastAPI serve esses ficheiros, a API e o WebSocket na mesma porta. Depois de uma alteração no frontend, volta a executar `npm --prefix frontend run build` e recarrega a página. A primeira compilação tem de estar pronta antes de arrancar o FastAPI.

## Execução no computador

Na raiz do projeto, arranca o simulador num terminal.

**Linux e macOS**

```bash
SMARTDRIVE_ROBOT_MODE=simulated .venv/bin/python -m uvicorn app.main:app --app-dir backend \
  --host 127.0.0.1 --port 8765 --proxy-headers --forwarded-allow-ips 127.0.0.1
```

**Windows PowerShell**

```powershell
$env:SMARTDRIVE_ROBOT_MODE = 'simulated'
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8765 --proxy-headers --forwarded-allow-ips 127.0.0.1
```

Abre <http://127.0.0.1:8765> e verifica <http://127.0.0.1:8765/api/health>. O resultado esperado é `{"status":"ok","robotMode":"simulated"}`. Podes verificar a sessão em duas janelas do mesmo computador, usando um papel distinto em cada uma.

## Acesso nos telemóveis com ngrok

Com o FastAPI em execução, abre o túnel num segundo terminal.

```bash
ngrok http http://127.0.0.1:8765
```

Abre o URL **HTTPS** mostrado pelo ngrok nos dois telemóveis. Se a página de aviso do ngrok aparecer, toca em **Visit Site**. O túnel expõe a aplicação e a sinalização pela mesma origem. O navegador liga-se à sessão por `wss://`. Mantém o FastAPI e o ngrok ativos durante o ensaio e termina o túnel com `Ctrl+C`. [WebSockets no ngrok](https://ngrok.com/docs/using-ngrok-with/websockets).

### Vídeo e ecrã inteiro

1. Liga os dois telemóveis à mesma rede Wi-Fi ou hotspot para o primeiro ensaio de vídeo.
2. Abre o URL HTTPS do ngrok num telemóvel, entra como **Camera** e escolhe um identificador como `teste-video`. Toca em **Ativar câmara** e concede acesso.
3. No outro telemóvel, abre o mesmo URL, entra como **Driver** com o mesmo identificador e confirma **Vídeo em direto**.
4. Em cada modo, toca em **Ecrã inteiro**. No Driver, roda o telemóvel para a horizontal se aparecer a indicação. Confirma que **STOP** e **Sair do ecrã inteiro** estão acessíveis.

O vídeo WebRTC segue diretamente entre os dispositivos. Se ambos aparecem ligados mas falta vídeo, verifica as permissões da câmara e se a rede permite comunicação entre clientes. Depois, desativa e volta a ativar a câmara. A variável opcional `VITE_SMARTDRIVE_STUN_URL`, definida antes da compilação, permite indicar um servidor STUN para ajudar os dispositivos a estabelecer a ligação direta. [Detalhes do vídeo](protocolo.md#sinalização-webrtc).

### Giroscópio e marcha simulada

- Para verificar o giroscópio, entra como **Driver**, abre **Diagnóstico do giroscópio** e toca em **Ativar giroscópio**. Aceita a permissão se for pedida e roda o telemóvel. Confirma **Dados recebidos pelo PC** na interface e `Giroscopio sessao=…` no terminal do FastAPI.
- Para testar o controlo, desbloqueia a rotação, segura o telemóvel na horizontal e toca em **Ativar inclinação**, **Calibrar neutro** e **Armar marcha**. Inclina o telemóvel e observa os alvos das rodas na vista normal. Toca em **STOP** e confirma a paragem e os dois alvos a zero. [Controlo simulado](protocolo.md#comandos-e-estado).

## Painel do servidor

Corre `npm run build` em `frontend/` para compilar a aplicação dos telemóveis e o módulo de vídeo do painel. Depois usa o comando abaixo a partir da raiz do projeto para arrancar as duas aplicações no mesmo processo. Se outro servidor já estiver a usar a porta 8765, encerra esse processo antes de arrancar. A opção `--app-port` permite escolher outra porta para a aplicação e `--monitor-port` escolhe a do painel.

```bash
mkdir -p certs
SMARTDRIVE_ROBOT_MODE=simulated .venv/bin/python -u -m backend.app.monitor \
  2>&1 | tee -a certs/thymio-bancada.log
```

Abre <http://127.0.0.1:8766> no computador. Mantém o ngrok apontado à porta da aplicação dos telemóveis, `8765` por defeito. As duas portas escutam em localhost. A página, os recursos e o WebSocket do painel são servidos pela porta 8766.

Ao ligar ou voltar a ligar, o painel recebe o estado atual das sessões, do Thymio e as últimas 30 linhas de `certs/thymio-bancada.log`. A seguir recebe apenas alterações, pelo WebSocket. **Pausar log** fixa o texto para leitura enquanto o restante painel continua a atualizar. **Retomar log** mostra as linhas mais recentes.

Seleciona uma sessão e clica em **Ver câmara**. A Camera tem de estar a capturar no telemóvel. O painel recebe vídeo por uma ligação WebRTC própria, mesmo quando só a Camera está ligada. O estado **Camera ↔ Driver** continua a mostrar o que o Driver reporta. A secção **Pré-visualização no PC** mostra o estado dos fotogramas recebidos no painel. Para o primeiro ensaio, usa a mesma rede Wi-Fi no PC e no telemóvel. Se a ligação de vídeo falhar com a captura ativa, usa **Tentar novamente**.

No Windows, usa PowerShell 7 para gravar o log em UTF-8. [Referência do Tee-Object](https://learn.microsoft.com/pt-br/powershell/module/microsoft.powershell.utility/tee-object?view=powershell-7.5).

```powershell
New-Item -ItemType Directory -Force -Path certs | Out-Null
$env:SMARTDRIVE_ROBOT_MODE = 'simulated'
.\.venv\Scripts\python.exe -u -m backend.app.monitor 2>&1 | Tee-Object -FilePath .\certs\thymio-bancada.log -Append
```

Define `SMARTDRIVE_BENCH_LOG` se o registo de bancada estiver noutro caminho. Para usar o painel num ensaio físico, mantém as definições e a política de acesso descritas na secção seguinte ao arrancar o módulo `backend.app.monitor`.

## Ensaio físico pelo dongle

O modo físico requer acesso HTTPS reservado à equipa. O identificador da sessão emparelha os dispositivos, pelo que o comando de túnel público acima se destina ao simulador. Antes de usar o ngrok com o Thymio ligado, configura uma política que autentique e autorize apenas a equipa e verifica que uma janela sem sessão autorizada fica bloqueada. [Restrição de acesso por email no ngrok](https://ngrok.com/docs/gateway/traffic-policy/examples/oauth-protection).

1. Liga o dongle USB emparelhado, abre o Thymio Suite e liberta o nó caso esteja ocupado no Aseba Studio. Nos primeiros ensaios, mantém as rodas levantadas.
2. Instala as dependências de hardware no ambiente virtual e identifica o nó. Em PowerShell, substitui `.venv/bin/python` por `.\.venv\Scripts\python.exe`.

   ```bash
   .venv/bin/python -m pip install -r backend/requirements-hardware.txt
   .venv/bin/python -m tdmclient list --tdmaddr=127.0.0.1
   ```

3. Substitui `SMARTDRIVE_ROBOT_MODE=simulated` por `SMARTDRIVE_ROBOT_MODE=thymio` no comando do teu sistema e define `SMARTDRIVE_TDM_NODE_ID` no mesmo terminal antes de arrancar o FastAPI. Em Bash, usa `export SMARTDRIVE_TDM_NODE_ID='ID_DO_NO'`. Em PowerShell, usa `$env:SMARTDRIVE_TDM_NODE_ID = 'ID_DO_NO'`. Mantém um único processo do backend e o TDM em localhost.
4. Arranca o túnel com a política preparada. No endereço HTTPS autorizado, confirma `robotMode: thymio` em `/api/health`. Na vista Driver, confirma **Thymio Wireless** e aguarda a indicação de que o robô está desarmado e pronto.

   ```bash
   ngrok http http://127.0.0.1:8765 --traffic-policy-file caminho-da-politica.yml
   ```

5. Calibra na horizontal, arma no neutro e verifica os alvos das rodas. Com a velocidade base padrão, o neutro pede `40 / 40`. Verifica a viragem para os dois lados e o **STOP** com as rodas levantadas. Confirma visualmente a paragem nos ensaios de perda de ligação. [Ensaios de bancada](validacao.md#funcionalidades-atuais).

## Configuração

| Variável | Valor padrão | Quando usar |
| --- | --- | --- |
| `SMARTDRIVE_ROBOT_MODE` | `simulated` | Seleciona `simulated` ou `thymio` ao arrancar o backend. |
| `SMARTDRIVE_TDM_NODE_ID` | Vazio | Obrigatória em modo físico. Usa o identificador indicado pelo TDM. |
| `SMARTDRIVE_THYMIO_BASE_SPEED` | `40` | Ajuste de bancada em modo físico. Declara um inteiro entre 40 e 55 antes de arrancar. |
| `VITE_SMARTDRIVE_STUN_URL` | Vazio | URL STUN opcional para a compilação do frontend. |

Os comandos passam as variáveis ao processo. Um ficheiro `.env` precisa de ser carregado pelo teu terminal antes de arrancar o backend. O watchdog atual usa 300 ms definidos no código.
