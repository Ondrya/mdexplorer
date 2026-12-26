---
title: "Demo: Repo Viewer"
---

# Demo: Repo Viewer

Небольшой репозиторий для ручной проверки вьюера: ссылки, якоря, таблицы, история и диаграммы.

- [Руководство пользователя](docs/guide.md)
- [Архитектура](docs/architecture/) — ссылка на папку с `README.md`
- [Раздел «Диаграммы» в руководстве](docs/guide.md#диаграммы)
- [Файл кода с подсветкой строк](src/sample.ts#L1-L6) — откроется в редакторе VS Code
- [Внешняя ссылка](https://code.visualstudio.com/)
- [Несуществующий документ](docs/missing.md) — должен появиться понятный тост

![Логотип демо](assets/logo.svg)

## Возможности

- [x] Дерево документов и оглавление
- [x] Переходы по ссылкам и якорям
- [ ] Полнотекстовый поиск

| Ссылка | Ожидаемое поведение |
| --- | --- |
| `docs/guide.md` | Открывается в Repo Viewer |
| `docs/architecture/` | Находит `README.md` в папке |
| `https://…` | Открывается в браузере |

## Схема работы

```mermaid
flowchart LR
  A[Markdown] --> B{Тип ссылки}
  B -->|Документ| C[Repo Viewer]
  B -->|Файл| D[Редактор VS Code]
  B -->|URL| E[Браузер]
```

## Последовательность запроса PlantUML

```plantuml
@startuml
actor Читатель
participant "Repo Viewer" as Viewer
participant "PlantUML server" as Server

Читатель -> Viewer: открывает документ
Viewer -> Server: POST /svg (исходник диаграммы)
Server --> Viewer: SVG
Viewer --> Читатель: диаграмма или ошибка
@enduml
```

## Быстрый пример без обёртки

```plantuml
Alice -> Bob: Привет!
Bob --> Alice: Привет, Bob
```
