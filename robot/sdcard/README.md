# Áudio para o microSD do Thymio

`P0.wav` foi convertido do MP3 local
`backend/app/robot/music/HINO DO BOTAFOGO-RJ.mp3`. Contém o áudio completo
(aproximadamente 1 min 50 s), mono, PCM unsigned 8 bits a 8000 Hz, sem metadados
adicionais no cabeçalho WAV. O MP3 original não foi alterado.

O utilizador confirmou que moveu P0.wav para o cartão; este ficheiro e o MP3
deixaram entretanto de estar no projeto. O áudio é lido do cartão pelo robô,
sem depender de os ficheiros continuarem no computador. Para regenerar o WAV,
volta a colocar o MP3 no caminho indicado acima.

## Preparar o cartão

1. Guarda noutro local os ficheiros que queiras conservar: formatar apaga-os.
2. Usa FAT32. Se o cartão já está em FAT32, não é preciso reformatar.
   O cartão de 2 GB ou menos indicado pelo utilizador é a opção preferida.
3. Copia **apenas `P0.wav` para a raiz do cartão**, sem pasta à volta.
4. Ejeta o cartão do computador. Insere-o no Thymio desligado e volta a ligá-lo.
5. Reinicia o backend para carregar o programa Aseba atualizado e atualiza o
   Driver. Um toque em **Buzina** pede reprodução; outro interrompe o áudio.

O backend envia comandos, não transfere o áudio para o cartão. Não foi copiado
nem formatado qualquer cartão automaticamente. O firmware verifica presença de
cartão; a confirmação do comando não verifica a existência/descodificação do
ficheiro. Se não houver som, verifica nome `P0.wav`, localização na raiz, formato
do cartão e volume do Thymio. Faz primeiro o ensaio com o robô parado.

Para voltar a gerar o WAV a partir do MP3 (requer FFmpeg), na raiz do projeto:

```bash
.venv/bin/python robot/prepare_horn.py
```

[Formato oficial do áudio e cartão](https://www.thymio.org/products/programming-with-thymio-suite/program-thymio-vpl3/vpl3-documentation/)
e [cartões recomendados](https://www.thymio.org/faq/how-to-record-and-use-a-sound-effect-for-thymio/).
