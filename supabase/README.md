# Деплой онлайн таблицы лидеров в Supabase

Проект Supabase: `ngsonqwylcwcziwxurkc` (таблицы с префиксом `sayan_runner_`, с кликером не пересекаются).

1. Открой Supabase SQL Editor для проекта `ngsonqwylcwcziwxurkc` и выполни файл `supabase/migrations/001_runner_leaderboard.sql`.
2. Из папки `D:\Anti-Gravitasia\sayan-runner-3d` задеплой Edge Function:

```powershell
npx supabase functions deploy sayan-runner --project-ref ngsonqwylcwcziwxurkc --no-verify-jwt
```

Пока функция не задеплоена или сеть недоступна, игра сама работает в режиме локальной таблицы лидеров (свои рекорды и соперники из открытых ссылок вызова `#g=`).
