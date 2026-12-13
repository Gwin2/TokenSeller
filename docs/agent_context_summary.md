# Контекст агента

- TokenSeller — локальный терминал Binance Spot с портфелем, JSON-стратегиями, бэктестом и paper-счетами; реальные ордера, ключи биржи и ML не поддерживаются.
- `main` содержит `v0.1.3`, а `dev` — последующие заметки о проверке Docker; релиз включает ZIP, TAR.GZ и `SHA256SUMS`.
- GitHub Actions проверяет три ОС и Docker; PR требуют метки `area:*`, `priority:*`, `complexity:*`. В `ci/woodpecker-checks` добавлены ESLint и Woodpecker, проверки прошли локально и в Node 22.13 Docker.
- В `feature/market-favicon` заменена иконка вкладки на растущий график в цветах приложения; SVG/XML и production build проверены. Встроенный браузер недоступен для визуальной проверки.
- Опубликованы `bugfix/serialize-state-saves` и `ci/woodpecker-checks`; PR ещё не созданы из-за 403 GitHub-коннектора и сбоя управления браузером.
