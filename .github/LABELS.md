# Метки задач и PR

Каждой задаче и PR назначайте хотя бы одну метку area:*, ровно одну priority:* и ровно одну complexity:*. Метки bug, enhancement и documentation можно добавлять отдельно.

| Группа | Значения | Как выбирать |
| --- | --- | --- |
| Область | area:market, area:portfolio, area:strategy, area:paper, area:ui, area:backend, area:ci, area:docs, area:release | Все реально затронутые части |
| Приоритет | priority:P0, priority:P1, priority:P2, priority:P3 | P0 — безопасность или потеря данных; P1 — блокирует ближайший выпуск; P2 — плановая работа; P3 — позже |
| Сложность | complexity:S, complexity:M, complexity:L, complexity:XL | S — точечная; M — несколько файлов; L — крупная функция; XL — несколько этапов |

CI проверяет наличие каждой группы на PR. Приоритет и сложность выбирает автор по фактическому риску и объёму.
