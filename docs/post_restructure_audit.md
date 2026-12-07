*   9f91ae4 chore: release documentation baseline v0.0
|\
| *   2145604 docs: integrate TokenSeller v1 plan (#1)
| |\
| | * c7339c7 docs: plan TokenSeller v1 implementation
| |/
* / 220bb13 docs: plan TokenSeller v1 implementation
|/
* 18ec6e6 docs: define trading terminal v1

## Сопоставление с исходной историей

- Исходный корневой коммит `18ec6e6` сохранён как база `dev`.
- Исходный план `220bb13` перенесён в `c7339c7` с прежним автором, авторской датой и сообщением. Группа: проектирование TokenSeller v1, тип `docs`.
- [PR #1](https://github.com/Gwin2/TokenSeller/pull/1) слит в `dev` коммитом `2145604`; ветка `release/v0.0` указывает на него.
- Новый `main` — релизный merge-коммит `9f91ae4`; `backup/pre-restructure` сохраняет старый `main` (`220bb13`). Временная feature-ветка удалена.
- `git diff --exit-code 220bb133dd34839d59d80fd670ae78d25cd010b5 main` завершился с кодом 0: дерево файлов идентично. У PR не было CI-проверок, поскольку CI в исходной истории не настроен.
