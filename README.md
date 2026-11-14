# Thymio SmartDrive

Projeto académico de condução em primeira pessoa de um Thymio Wireless. Os dois telemóveis abrem a mesma aplicação web. O **Driver** conduz por inclinação, vê o vídeo e recebe alertas. A **Camera**, montada no Thymio, transmite pela câmara traseira. O computador gere a sessão, comunica com o robô por dongle USB Wireless e analisa amostras do vídeo.

A versão atual permite ligar Driver e Camera à mesma sessão por WebSocket e testar o giroscópio do Driver em modo simulado.

## Arrancar o projeto

- [Desenvolvimento local](docs/ambiente.md#execução-no-computador) com FastAPI e Vite.
- [HTTPS com ngrok](docs/ambiente.md#teste-do-giroscópio-por-https-com-ngrok) para testar no celular, inclusive por hotspot.

## Estrutura

| Caminho | Conteúdo previsto |
| --- | --- |
| `frontend/src/pages/` | Seleção de modo, Driver e Camera |
| `frontend/src/components/` | Vídeo, alertas, estado da ligação e botão STOP |
| `frontend/src/services/` | Sensores, protocolo, WebSocket, WebRTC e amostragem |
| `backend/app/api/` e `backend/app/session/` | Entradas HTTP/WebSocket, validação e emparelhamento |
| `backend/app/robot/` | Motor diferencial, paragens e adaptadores simulado e Thymio |
| `backend/app/video/` e `backend/app/vision/` | Sinalização, receção de frames e deteção de sinais |
| `robot/aseba/` | Programa de paragem e proteção local no robô |
| `backend/tests/` | Local para os testes a adicionar por etapa |
| `docs/` | Guias de desenvolvimento e integração |

## Documentação

- [Ambiente de desenvolvimento](docs/ambiente.md) — dependências, variáveis, HTTPS e ligação ao Thymio.
- [Arquitetura](docs/arquitetura.md) — fluxos de controlo, vídeo e alertas.
- [Protocolo](docs/protocolo.md) — contrato inicial entre React e FastAPI.
- [Plano de desenvolvimento](docs/plano.md) — sequência de trabalho e critérios de conclusão.
- [Validação](docs/validacao.md) — testes em bancada, latência e ensaio final.

[Conversa de referência](https://chatgpt.com/share/6af703cb-9780-83eb-9c95-aa98bc1f4517)
