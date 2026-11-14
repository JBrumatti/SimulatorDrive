# Ambiente de desenvolvimento

## Ferramentas

Usar Python 3.10 ou superior e Node.js 22.12 ou superior com npm. Para o ensaio físico, preparar o Thymio Wireless, o dongle USB emparelhado, o computador e dois telemóveis na mesma rede Wi-Fi. Confirmar o acesso à câmara e aos sensores no Safari antes da demonstração. [Vite](https://vite.dev/guide/), [Device Orientation](https://www.w3.org/TR/orientation-event/), [Media Capture](https://www.w3.org/TR/mediacapture-streams/)

A partir da raiz do projeto:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements-dev.txt
npm --prefix frontend ci
cp .env.example .env
```

Na etapa de integração do Thymio, instalar `backend/requirements-hardware.txt`. Na etapa de visão, instalar `backend/requirements-vision.txt` no mesmo ambiente virtual. Cada ficheiro inclui as dependências base.

## Variáveis propostas

O ficheiro `.env.example` contém os valores iniciais que `backend/app/config.py` deverá ler de `os.environ` quando for implementado. Os comandos abaixo exportam as variáveis para o processo do backend.

| Variável | Valor inicial | Uso |
| --- | --- | --- |
| `SMARTDRIVE_ROBOT_MODE` | `simulated` | Seleciona o adaptador. A etapa física acrescenta `thymio`. |
| `SMARTDRIVE_WATCHDOG_MS` | `300` | Prazo máximo inicial sem comando de marcha válido no backend. O temporizador Aseba precisa do seu próprio valor e ensaio. |
| `SMARTDRIVE_VISION_ENABLED` | `false` | Ativa a receção de frames e o processamento de visão depois de implementados. |
| `SMARTDRIVE_TDM_NODE_ID` | Opcional | Identifica o Thymio emparelhado a usar no modo físico. |

## Execução no computador

Depois de instalar as dependências, corre o backend a partir da raiz do projeto.

```bash
source .venv/bin/activate
set -a
source .env
set +a
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000 --reload
```

Noutro terminal, corre `npm --prefix frontend run dev` e abre `http://127.0.0.1:5173`. O Vite encaminha `/api`, incluindo WebSocket, para a porta 8000. Usa o mesmo identificador de sessão em duas janelas para ligar Driver e Camera.

## Teste do giroscópio por HTTPS com ngrok

Instala o agente ngrok e, na primeira utilização neste PC, guarda o authtoken da tua conta com `ngrok config add-authtoken O_TEU_TOKEN`. Guarda-o apenas na configuração local do agente. [Instalação e autenticação do ngrok](https://ngrok.com/docs/gateway/endpoints/agent-cli-quickstart).

Na raiz do projeto, compila o frontend e arranca o FastAPI na porta 8765 num terminal com o ambiente virtual ativo. O FastAPI serve a página compilada, a API e o WebSocket na mesma origem.

```bash
npm --prefix frontend run build
source .venv/bin/activate
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8765
```

Noutro terminal, abre o túnel.

```bash
ngrok http http://127.0.0.1:8765
```

1. Abre no celular o link `https://…` mostrado pelo ngrok. Se aparecer um aviso do ngrok, toca em **Visit Site**.
2. Abre `/api/health` no mesmo endereço e confirma `{"status":"ok","robotMode":"simulated"}`.
3. Volta à página inicial, entra como **Driver**, toca em **Ativar giroscópio** e aceita a permissão se for pedida.
4. Gira o telefone. Confirma **Dados recebidos pelo PC** na página e procura `Giroscopio sessao=…` no terminal do FastAPI. Os valores são velocidades de rotação em graus por segundo.

Mantém os dois terminais ativos durante o teste e encerra o túnel com `Ctrl+C` quando terminares. Depois de alterações no frontend, volta a gerar a build.

Para testar a marcha simulada pelo mesmo link, entra como **Driver**, desbloqueia a rotação do ecrã e segura o celular na horizontal. Toca em **Ativar inclinação**, **Calibrar neutro** e **Armar marcha**. Inclina o celular e observa os alvos das rodas. Toca em **STOP** e confirma que os dois alvos voltam a zero e a marcha fica desarmada. Repete no sentido de paisagem oposto com uma nova calibração. [Spec do controlo simulado](specs/03-controlo-simulado-inclinacao-stop.md).

## Execução prevista nos telemóveis

### Teste da ligação por HTTP na rede local

Com o FastAPI a correr em `127.0.0.1:8000`, liga o celular à mesma rede do PC. Usa `ipconfig` para ver o IPv4 do PC. No terminal do frontend, substitui o endereço de exemplo e arranca o Vite.

```powershell
$env:SMARTDRIVE_LAN_IP = '192.168.1.20'
npm --prefix frontend run dev:lan
```

No celular, abre `http://192.168.1.20:5173/api/health` com o teu IP. Depois abre `http://192.168.1.20:5173`, entra como **Driver** e confirma **Ligação ao servidor → Ligada**. Se a página ficar inacessível, verifica a porta TCP `5173` no firewall do Windows, no perfil de rede privada.

O giroscópio requer um contexto seguro no navegador. HTTP no IPv4 privado serve para verificar a ligação e o WebSocket. No Android, podes testar o sensor por HTTP encaminhando o `localhost` do celular para o PC. No Safari do iPhone, usa o modo HTTPS abaixo para o teste do sensor na rede local. [W3C Device Motion](https://www.w3.org/TR/orientation-event/#devicemotion-event), [Chrome DevTools](https://developer.chrome.com/docs/devtools/remote-debugging/local-server/).

### Giroscópio por HTTP no Android

Com o backend e o Vite padrão (`npm --prefix frontend run dev`) a correr no PC, liga o Android por USB com a depuração USB ativa e confirma a autorização no aparelho. Com o Android Platform Tools disponível no PC, executa os seguintes comandos. Em Android 11 ou superior, também podes ligar o ADB por Wi-Fi através da depuração sem fios. [Android Debug Bridge](https://developer.android.com/tools/adb), [Encaminhamento de porta](https://developer.android.com/develop/ui/views/layout/webapps/access-local-server).

```powershell
adb devices
adb reverse tcp:5173 tcp:5173
```

No Chrome do celular, abre `http://localhost:5173`. Entra como **Driver**, toca em **Ativar giroscópio**, gira o aparelho e verifica as leituras no terminal do FastAPI. Para terminar o encaminhamento, usa `adb reverse --remove tcp:5173`.

### Giroscópio por HTTPS na rede local

Liga o PC e o celular à mesma rede Wi-Fi privada. Corre `ipconfig` no PC e anota o IPv4 da interface ligada a essa rede. Com o [mkcert](https://github.com/FiloSottile/mkcert#windows) instalado, executa na raiz do projeto em PowerShell, substituindo o IPv4 de exemplo.

```powershell
$env:SMARTDRIVE_LAN_IP = '192.168.1.20'
New-Item -ItemType Directory -Force certs | Out-Null
mkcert -install
mkcert -cert-file certs/smartdrive.pem -key-file certs/smartdrive-key.pem $env:SMARTDRIVE_LAN_IP
mkcert -CAROOT
```

Da pasta indicada por `mkcert -CAROOT`, transfere para o celular apenas `rootCA.pem`. No iPhone, instala o perfil e ativa a confiança total em **Ajustes → Geral → Sobre → Ajustes de Confiança de Certificados**. No Android, instala o ficheiro como **certificado de CA** nas definições de segurança e abre o site no Chrome. Os nomes dos menus variam por fabricante. [mkcert para dispositivos móveis](https://github.com/FiloSottile/mkcert#mobile-devices), [Apple Support](https://support.apple.com/en-ie/102390).

Arranca o FastAPI num terminal. Numa instalação nova, prepara primeiro `.venv` e instala `backend/requirements-dev.txt`.

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

No terminal onde definiste `SMARTDRIVE_LAN_IP`, arranca o Vite. Num checkout novo, corre primeiro `npm --prefix frontend ci`.

```powershell
npm --prefix frontend run dev:lan:https
```

1. No navegador do celular, abre `https://192.168.1.20:5173/api/health` com o IPv4 real. Confirma que abre sem aviso de certificado e apresenta `{"status":"ok","robotMode":"simulated"}`.
2. Abre a raiz do mesmo endereço. Entra como **Driver** numa sessão como `teste-gyro`, toca em **Ativar giroscópio** e aceita o pedido de movimento se aparecer.
3. Gira o celular continuamente durante alguns segundos. Confirma **Dados recebidos pelo PC** e verifica `Giroscopio sessao=teste-gyro ...` no terminal do FastAPI. Depois de pousar o celular, as velocidades devem voltar para perto de zero. Ao sair ou mudar de app, os registos dessa ligação param.

Se a página nem abrir, verifica se o firewall permite TCP `5173` para a rede privada e se o Wi-Fi permite a comunicação entre dispositivos. Se o IPv4 do PC mudar, gera o certificado para o novo endereço e atualiza `SMARTDRIVE_LAN_IP` antes de arrancar o Vite.

### Build servida pelo FastAPI

Gera a build com `npm --prefix frontend run build` antes de arrancar o FastAPI. Para HTTPS local, criar um certificado para o IP do computador usando uma CA de desenvolvimento, por exemplo com `mkcert`. Instalar apenas o certificado público da CA nos telemóveis de teste e ativar a confiança SSL/TLS nas definições do iOS. Guardar a chave privada da CA no computador. [mkcert](https://github.com/FiloSottile/mkcert), [Apple Support](https://support.apple.com/en-us/102390)

```bash
mkdir -p certs
# Trocar 192.168.1.20 pelo IP do computador na rede de teste.
mkcert -cert-file certs/smartdrive.pem -key-file certs/smartdrive-key.pem 192.168.1.20
python -m uvicorn app.main:app --app-dir backend --host 192.168.1.20 --port 8443 \
  --ssl-certfile certs/smartdrive.pem --ssl-keyfile certs/smartdrive-key.pem
```

Correr o comando no terminal com o ambiente virtual e as variáveis exportadas. Abrir `https://192.168.1.20:8443` no Safari dos dois telemóveis e usar o mesmo identificador de sessão. Usar uma rede de desenvolvimento privada, pois o identificador de sessão serve para emparelhar os dispositivos. Se ambos abrem a página mas o vídeo falha, verificar se a rede Wi-Fi permite comunicação direta entre clientes. A pasta `certs/` e o ficheiro `.env` estão no `.gitignore`.

## Thymio Wireless

Ligar o dongle, abrir o Thymio Suite e confirmar que o Thymio Device Manager reconhece o robô. Identificar o nó antes de preencher `SMARTDRIVE_TDM_NODE_ID`. Fechar os editores ou programas que tenham adquirido o nó, para que o backend o possa bloquear. O primeiro ensaio de motores é feito com as rodas levantadas. [Cliente TDM da EPFL](https://github.com/epfl-mobots/tdm-python)

### Ensaio físico pelo dongle

Confirma primeiro que o Thymio Wireless está disponível com `python -m tdmclient list --tdmaddr=127.0.0.1`. Deixa o Thymio Suite aberto e liberta o nó no Aseba Studio caso esteja ocupado. Prepara o certificado HTTPS local conforme os passos acima e instala as dependências de hardware no ambiente virtual. Mantém as rodas levantadas nos primeiros ensaios e usa a rede local para o teste físico.

```bash
source .venv/bin/activate
python -m pip install -r backend/requirements-hardware.txt
npm --prefix frontend run build
export SMARTDRIVE_ROBOT_MODE=thymio
export SMARTDRIVE_TDM_NODE_ID='<ID da listagem do tdmclient>'
```

Define `SMARTDRIVE_OPERATOR_TOKEN` com um código aleatório de pelo menos 16 caracteres numa variável de ambiente. Se o guardares no ficheiro `.env` local, exporta as variáveis com `set -a; source .env; set +a` antes de arrancar. Nunca guardes o código no repositório. Arranca o FastAPI com **um processo** e HTTPS direto. Evita expor a porta do TDM na rede pública. Substitui o IP de exemplo pelo IP local para o qual geraste o certificado.

```bash
python -m uvicorn app.main:app --app-dir backend --host 192.168.1.20 --port 8443 \
  --ssl-certfile certs/smartdrive.pem --ssl-keyfile certs/smartdrive-key.pem
```

1. No celular, abre o endereço HTTPS local e entra como Driver. Confirma que a interface mostra **Thymio Wireless** e **Desarmado**.
2. Desbloqueia a rotação, segura o celular em paisagem, ativa a inclinação e calibra o neutro. Introduz o código do operador e toca em **Armar marcha** com o celular imóvel. Confirma os alvos `40 / 40` e observa a rotação das rodas.
3. Inclina para os dois lados e observa a diferença entre rodas. Volta ao neutro e toca em **STOP**. Confirma a paragem do robô e o retorno dos alvos a zero. Repete no sentido de paisagem oposto.
4. Em novos ensaios, verifica a paragem ao fechar a app e ao retirar o dongle. Após uma perda do dongle, confirma a paragem visualmente. A interface volta a confirmar os alvos depois de restabelecer o canal. Mantém o robô suspenso durante todos estes testes.

Se precisares de ajustar a velocidade base, define `SMARTDRIVE_THYMIO_BASE_SPEED` entre 40 e 55. O diferencial disponível diminui para respeitar o limite de 60 por roda. [Spec do ensaio físico](specs/04-integracao-thymio-dongle.md).
