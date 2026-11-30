# Câmara com EfficientDet padrão

Na pasta `SimulatorDrive`, corre:

```bash
python3 camera.py
```

O lançador prepara automaticamente `.venv-efficientdet`, as dependências e o modelo na primeira utilização. Abre a webcam sem backend, ngrok ou Thymio. Nas execuções seguintes reutiliza o ambiente e o modelo guardado em `.cache-efficientdet/`.

Por defeito, mostra caixas do modelo e avisos de **STOP** e **Semáforo detetado**, no canto superior esquerdo. Ambas as classes usam limiar **0,40** e confirmação em dois fotogramas, a até cinco análises por segundo. O terminal mostra as mudanças de deteção.

Não identifica cores nem passadeiras. O EfficientDet padrão tem `stop sign` e `traffic light`, mas não tem uma classe de sinal de passadeira. Foram retiradas as regras anteriores de placa portuguesa e de riscas no chão. Um modelo treinado com essa classe será necessário para reconhecer passadeiras pelo modelo.

Para outra webcam:

```bash
python3 camera.py --camera 1
```

Para uma fotografia (análise direta, sem confirmação temporal):

```bash
python3 camera.py --image "/caminho/fotografia.jpg"
```

Para mostrar todas as classes do modelo, sem confirmação temporal:

```bash
python3 camera.py --raw
```

`--raw --only-traffic` limita esse modo a STOP/semáforos. `--threshold 0.4` permite indicar o limiar explicitamente; 0,40 já é o valor por defeito em todos os modos. Q/Esc ou fechar a janela termina o programa.

Requer Python 3.10, 3.11 ou 3.12. No Windows, usa `py -3.12 camera.py`. A ajuda `python3 camera.py --help` não instala dependências nem abre a câmara.

A inferência corre localmente através de MediaPipe. `efficientdet_demo.py` carrega o modelo; `camera_vision.py` confirma as classes e desenha avisos, sem regras de cor ou geometria nacional. O modelo INT8 é o mesmo da aplicação web. A precisão com os sinais reais ainda precisa de observação.

[Guia oficial do Object Detector em Python](https://ai.google.dev/edge/mediapipe/solutions/vision/object_detector/python).
