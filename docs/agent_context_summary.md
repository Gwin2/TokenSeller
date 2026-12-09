# Контекст агента

- TokenSeller — локальный терминал Binance Spot с портфелем, JSON-стратегиями, бэктестом и paper-счетами; реальные ордера, ключи биржи и ML не поддерживаются.
- `v0.1.3` включён в `main` через PR #15 после PR #14 в `dev`; сохранены `backup/pre-restructure`, аудиты истории и предыдущие выпуски.
- Docker Desktop: образ `tokenseller:0.1.3`, контейнер `tokenseller` на `127.0.0.1:4173`, SQLite в томе `tokenseller-data`; проверены браузер, API и `docker restart`.
- CI на Ubuntu, Windows и macOS проверяет TypeScript, 30 тестов, сборку и аудит; Docker job собирает образ и проверяет API. PR требуют метки `area:*`, `priority:*`, `complexity:*`.
- GitHub Release `v0.1.3` содержит ZIP, TAR.GZ и `SHA256SUMS`; скачанные суммы совпали, наборы из 56 файлов одинаковы, Dockerfile и .dockerignore входят в оба архива.
