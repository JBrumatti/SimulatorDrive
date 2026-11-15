# Testes do backend

Os testes exercitam as sessões, o WebSocket, o simulador e a integração física com um adaptador de teste. Corre-os a partir da raiz do repositório, com o ambiente virtual ativo.

```bash
python -m pip install -r backend/requirements-dev.txt
python -m unittest discover -s backend/tests -v
```

O cliente de teste do FastAPI usa `httpx`. Para verificar vídeo, sensores e paragem com o equipamento real, segue o [plano de validação](../../docs/validacao.md).
