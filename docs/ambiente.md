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

Liga o dongle USB emparelhado, abre o Thymio Suite e liberta o nó caso esteja ocupado no Aseba Studio. As dependências do projeto já incluem o `tdmclient`. Identifica o Thymio Wireless no TDM local.

```bash
.venv/bin/python -m tdmclient list --tdmaddr=127.0.0.1
```

Em PowerShell, usa `.\.venv\Scripts\python.exe -m tdmclient list --tdmaddr=127.0.0.1`. Se ainda não tens um ficheiro `.env` na raiz, copia `.env.example` para `.env`. Define `SMARTDRIVE_TDM_NODE_ID` com o identificador encontrado e arranca o backend a partir da raiz. Se a tua configuração ainda define `SMARTDRIVE_ROBOT_MODE`, retira essa variável do terminal e do `.env`. Mantém um único processo do backend e o TDM em localhost.

**Linux e macOS**

```bash
.venv/bin/python -m uvicorn app.main:app --app-dir backend \
  --host 127.0.0.1 --port 8765 --proxy-headers --forwarded-allow-ips 127.0.0.1
```

**Windows PowerShell**

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8765 --proxy-headers --forwarded-allow-ips 127.0.0.1
```

Abre <http://127.0.0.1:8765> e verifica <http://127.0.0.1:8765/api/health>. O resultado `{"status":"ok","robotMode":"thymio"}` confirma que o servidor está a responder. Se o robô ficar inacessível, o Driver e o painel indicam **Indisponível** e bloqueiam a marcha até o Thymio confirmar alvos a zero. Para armar, abre a aplicação por HTTPS.

## Acesso nos telemóveis com ngrok

Configura uma política do ngrok que autentique e autorize apenas a equipa. O identificador da sessão serve para emparelhar os dispositivos. Com o FastAPI em execução, abre o túnel num segundo terminal e confirma que o acesso é recusado a partir de uma janela sem sessão autorizada. [Restrição de acesso por email no ngrok](https://ngrok.com/docs/gateway/traffic-policy/examples/oauth-protection).

```bash
ngrok http http://127.0.0.1:8765 --traffic-policy-file caminho-da-politica.yml
```

Abre o URL **HTTPS** mostrado pelo ngrok nos dois telemóveis. Se a página de aviso do ngrok aparecer, toca em **Visit Site**. O túnel expõe a aplicação e a sinalização pela mesma origem. O navegador liga-se à sessão por `wss://`. Mantém o FastAPI e o ngrok ativos durante o ensaio e termina o túnel com `Ctrl+C`. [WebSockets no ngrok](https://ngrok.com/docs/using-ngrok-with/websockets).

### Ensaio entre telemóveis sem Thymio

Na branch `camera-etapa-2`, o servidor arranca sem iniciar o TDM quando o ID do nó está vazio. O Driver pode receber vídeo e fica com a marcha desativada. Na raiz do projeto, compila o frontend e arranca o FastAPI.

```bash
npm --prefix frontend run build &&
  SMARTDRIVE_TDM_NODE_ID= .venv/bin/python -m uvicorn app.main:app --app-dir backend \
    --host 127.0.0.1 --port 8765 --proxy-headers --forwarded-allow-ips 127.0.0.1
```

Abre o túnel do ngrok para a porta 8765 e segue os passos de vídeo abaixo.

### Vídeo e ecrã inteiro

1. Liga os dois telemóveis à mesma rede Wi-Fi ou hotspot para o primeiro ensaio de vídeo.
2. Abre o URL HTTPS do ngrok num telemóvel, entra como **Camera** e escolhe um identificador como `teste-video`. Toca em **Ativar câmara** e concede acesso.
3. No outro telemóvel, abre o mesmo URL, entra como **Driver** com o mesmo identificador e confirma **Vídeo em direto**.
4. Em cada modo, toca em **Ecrã inteiro**. No Driver, roda o telemóvel para a horizontal se aparecer a indicação. Confirma que **STOP** e **Sair do ecrã inteiro** estão acessíveis.

O vídeo WebRTC segue diretamente entre os dispositivos. Se ambos aparecem ligados mas falta vídeo, verifica as permissões da câmara e se a rede permite comunicação entre clientes. Depois, desativa e volta a ativar a câmara. A variável opcional `VITE_SMARTDRIVE_STUN_URL`, definida antes da compilação, permite indicar um servidor STUN para ajudar os dispositivos a estabelecer a ligação direta. [Detalhes do vídeo](protocolo.md#sinalização-webrtc).

### Diagnóstico do giroscópio

Entra como **Driver**, abre **Diagnóstico do giroscópio** e toca em **Ativar giroscópio**. Aceita a permissão se for pedida e roda o telemóvel. Confirma **Dados recebidos pelo PC** na interface e `Giroscopio sessao=…` no terminal do FastAPI.

## Painel do servidor

Corre `npm run build` em `frontend/` para compilar a aplicação dos telemóveis e o módulo de vídeo do painel. Com `SMARTDRIVE_TDM_NODE_ID` definido no `.env`, usa o comando abaixo a partir da raiz do projeto para arrancar as duas aplicações no mesmo processo. Se outro servidor já estiver a usar a porta 8765, encerra esse processo antes de arrancar. A opção `--app-port` permite escolher outra porta para a aplicação e `--monitor-port` escolhe a do painel.

```bash
mkdir -p certs
.venv/bin/python -u -m backend.app.monitor \
  2>&1 | tee -a certs/thymio-bancada.log
```

Abre <http://127.0.0.1:8766> no computador. Mantém o ngrok apontado à porta da aplicação dos telemóveis, `8765` por defeito. As duas portas escutam em localhost. A página, os recursos e o WebSocket do painel são servidos pela porta 8766.

Ao ligar ou voltar a ligar, o painel recebe o estado atual das sessões, do Thymio e as últimas 30 linhas de `certs/thymio-bancada.log`. A seguir recebe apenas alterações, pelo WebSocket. **Pausar log** fixa o texto para leitura enquanto o restante painel continua a atualizar. **Retomar log** mostra as linhas mais recentes.

Seleciona uma sessão e clica em **Ver câmara**. A Camera tem de estar a capturar no telemóvel. O painel recebe vídeo por uma ligação WebRTC própria, mesmo quando só a Camera está ligada. O estado **Camera ↔ Driver** continua a mostrar o que o Driver reporta. A secção **Pré-visualização no PC** mostra o estado dos fotogramas recebidos no painel. Para o primeiro ensaio, usa a mesma rede Wi-Fi no PC e no telemóvel. Se a ligação de vídeo falhar com a captura ativa, usa **Tentar novamente**.

No Windows, usa PowerShell 7 para gravar o log em UTF-8. [Referência do Tee-Object](https://learn.microsoft.com/pt-br/powershell/module/microsoft.powershell.utility/tee-object?view=powershell-7.5).

```powershell
New-Item -ItemType Directory -Force -Path certs | Out-Null
.\.venv\Scripts\python.exe -u -m backend.app.monitor 2>&1 | Tee-Object -FilePath .\certs\thymio-bancada.log -Append
```

Define `SMARTDRIVE_BENCH_LOG` se o registo de bancada estiver noutro caminho.

## Ensaio físico pelo dongle

1. Levanta as rodas antes de armar. Abre a aplicação por HTTPS, com acesso reservado à equipa, e entra como **Driver**. Confirma **Thymio Wireless**, o estado **Desarmado** e os dois alvos a zero.
2. Desbloqueia a rotação e segura o telemóvel de pé em paisagem, com o lado comprido na horizontal e o ecrã virado para ti. Toca em **Ativar inclinação** e **Armar marcha**. Mantém essa posição até aparecer **Marcha armada** e confirma `0 / 0`.
3. Afasta a borda superior do ecrã para avançar e aproxima-a para recuar. Inclina mais para aumentar a velocidade e baixa a borda de um lado para virar enquanto o robô se move. Volta ao neutro para parar as rodas mantendo a marcha armada. Confirma os gestos nas duas orientações de paisagem.
4. Carrega em **STOP** nos dois sentidos de marcha e confirma as rodas paradas e `0 / 0`. Repete os ensaios de perda de ligação e de entrada com as rodas levantadas. [Ensaios de bancada](validacao.md#funcionalidades-atuais).

## Configuração

| Variável | Valor padrão | Quando usar |
| --- | --- | --- |
| `SMARTDRIVE_TDM_NODE_ID` | Vazio | Usa o identificador indicado pelo TDM para ativar o controlo físico. Deixa vazio para o ensaio de vídeo. |
| `SMARTDRIVE_THYMIO_BASE_SPEED` | `40` | Magnitude do alvo de cada roda em linha reta com a inclinação máxima. Aceita inteiros entre 40 e 200. |
| `SMARTDRIVE_BENCH_LOG` | `certs/thymio-bancada.log` | Caminho do log lido pelo painel, se usares outro ficheiro. |
| `VITE_SMARTDRIVE_STUN_URL` | Vazio | URL STUN opcional para a compilação do frontend. |

O backend lê o ID e a velocidade a partir do `.env` da raiz do projeto. As variáveis definidas no terminal têm prioridade. O watchdog atual usa 300 ms definidos no código.
