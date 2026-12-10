# SimulatorDrive

Condução em primeira pessoa de um robô Thymio pelo navegador. Um telemóvel montado no robô transmite vídeo por WebRTC e usa MediaPipe para detetar sinais de STOP, passadeiras H7 e semáforos. No segundo telemóvel, o condutor vê o vídeo, inclina o dispositivo para virar e usa pedais para acelerar, travar e recuar. O servidor FastAPI liga a interface React ao Thymio através do Thymio Device Manager (TDM).

Projeto da equipa **Caça-WildLoop F16** (João Brumatti, Dinis Garcia e Carlos Van-Dúnem) para Robôs Móveis, Ciências ULisboa, 2026/2027.

## Começar do zero

**Precisas de** Git, Python 3.10+, Node.js 22.12+ com npm, Thymio Suite e ngrok no computador. Usa um Thymio físico, um cabo USB de dados ou dongle Wireless emparelhado e dois telemóveis na mesma rede Wi-Fi.

1. **Clona o projeto e compila a aplicação.** Os comandos abaixo são para Linux e macOS. [Comandos para Windows](docs/ambiente.md#preparação).

   ```bash
   git clone https://github.com/JBrumatti/SimulatorDrive.git
   cd SimulatorDrive
   python3 -m venv .venv
   .venv/bin/python -m pip install -r backend/requirements.txt
   npm --prefix frontend ci
   npm --prefix frontend run build
   ```

2. **Liga o Thymio e arranca o servidor.** Confirma que o robô aparece no Thymio Suite e mantém o Suite aberto. Corre o comando, depois escolhe **1. Wireless** ou **2. Cabo USB direto** no terminal. A aplicação abre em <http://127.0.0.1:8765> e o painel de sessões e telemetria em <http://127.0.0.1:8766>.

   ```bash
   .venv/bin/python -m backend.app.monitor
   ```

3. **Abre o acesso HTTPS para os telemóveis.** Num segundo terminal, autentica o ngrok com o token da tua conta. Guarda a política de acesso da equipa como `ngrok-policy.yml` na pasta atual. [Como preparar a política do ngrok](docs/ambiente.md#acesso-nos-telemóveis-com-ngrok).

   ```bash
   ngrok config add-authtoken O_TEU_TOKEN
   ngrok http http://127.0.0.1:8765 --traffic-policy-file ngrok-policy.yml
   ```

4. **Entra na mesma sessão nos dois telemóveis.** Abre o URL HTTPS que o ngrok mostra e usa o mesmo identificador, por exemplo `pista-1`. No telemóvel do robô, escolhe **Camera** e toca em **Ativar câmara**. No outro, escolhe **Driver**, confirma o vídeo, segura o telemóvel em paisagem e toca em **Ativar direção**. Mantém as rodas levantadas no primeiro ensaio. [Procedimento de bancada](docs/ambiente.md#ensaio-físico-pelo-dongle).

## Resultados dos ensaios

O relatório da equipa descreve testes das transições de marcha em simulação e dos controlos no Thymio físico. No Chrome, o modelo identificou corretamente a cor em 74 de 91 cenas com semáforos impressos pequenos. A iluminação afetou a deteção e os atrasos de comunicação provocaram colisões em alguns ensaios de paragem por proximidade. A perda de vídeo gera um aviso no Driver. A paragem automática nesse caso continua por implementar. [Reconhecimento visual](docs/reconhecimento.md) · [Plano de desenvolvimento](docs/plano.md)
