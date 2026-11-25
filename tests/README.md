# Verificação dos alertas STOP

Na raiz do projeto, depois de instalar as dependências existentes:

```bash
node --experimental-strip-types --test --test-isolation=none tests/stopDetection.test.mjs tests/stopProtocol.test.mjs
.venv/bin/python -m unittest discover -s tests -p 'test_stop_alert.py' -v
npm --prefix frontend run build
```

Os testes Python usam um controlador que recusa qualquer comando de movimento e não estabelece ligação ao TDM.

## Ensaio de navegador

Requer Playwright disponível no ambiente e Google Chrome em `/usr/bin/google-chrome`. As variáveis `SMARTDRIVE_PLAYWRIGHT_MODULE` e `SMARTDRIVE_CHROME` permitem indicar outros caminhos. Os ficheiros de produção em `frontend/dist` têm de estar compilados.

Num terminal:

```bash
.venv/bin/python -m uvicorn serve_stop_alert:app --app-dir tests --host 127.0.0.1 --port 8875
```

Noutro terminal:

```bash
node tests/stopAlert.browser.mjs
```

Este servidor é exclusivo dos testes e usa o controlador simulado. O ensaio cria duas páginas com câmara sintética, verifica o fluxo de alertas com resultados controlados e, em separado, carrega o MediaPipe e o modelo reais. Guarda capturas em `/tmp/smartdrive-stop-ui`. Não valida o sinal físico da pista nem o desempenho dos telemóveis.
