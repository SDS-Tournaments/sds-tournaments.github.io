-- Регламент 2.2: колёса R18 SEMI-SLICK, три весовых диапазона по размеру задней резины.
-- Границы: ровно 1200 кг — 265/35, ровно 1450 кг — 285/35. Передние колёса тоже R18 SEMI-SLICK (размер не ограничен).
update public.app_settings set
  regulation_version = '2.2',
  regulation_ru = replace(regulation_ru,
    '**10.1. Вес.** Минимальный вес — 1050 кг.

**10.2. Колёса и шины.**

| Вес автомобиля | Задние колёса | Передние колёса |
|---|---|---|
| 1050–1200 кг | 265/35 R19 SEMI-SLICK | Не ограничено |
| 1200 кг и выше | 285/35 R19 SEMI-SLICK | Не ограничено |',
    '**10.1. Вес.** Минимальный вес — 1050 кг. Автомобили массой менее 1050 кг к этапу не допускаются.

**10.2. Колёса и шины.** Все колёса — R18 SEMI-SLICK. Размер задних колёс зависит от веса автомобиля:

| Вес автомобиля | Задние колёса | Передние колёса |
|---|---|---|
| 1050–1199 кг | 245/35 R18 SEMI-SLICK | R18 SEMI-SLICK, размер не ограничен |
| 1200–1449 кг | 265/35 R18 SEMI-SLICK | R18 SEMI-SLICK, размер не ограничен |
| 1450 кг и выше | 285/35 R18 SEMI-SLICK | R18 SEMI-SLICK, размер не ограничен |'),
  regulation_en = replace(regulation_en,
    '**10.1. Weight.** Minimum weight — 1050 kg.

**10.2. Wheels and tyres.**

| Car weight | Rear wheels | Front wheels |
|---|---|---|
| 1050–1200 kg | 265/35 R19 SEMI-SLICK | Unrestricted |
| 1200 kg and above | 285/35 R19 SEMI-SLICK | Unrestricted |',
    '**10.1. Weight.** Minimum weight — 1050 kg. Cars weighing less than 1050 kg are not allowed to enter a round.

**10.2. Wheels and tyres.** All wheels must be R18 SEMI-SLICK. The rear tyre size depends on the weight of the car:

| Car weight | Rear wheels | Front wheels |
|---|---|---|
| 1050–1199 kg | 245/35 R18 SEMI-SLICK | R18 SEMI-SLICK, size unrestricted |
| 1200–1449 kg | 265/35 R18 SEMI-SLICK | R18 SEMI-SLICK, size unrestricted |
| 1450 kg and above | 285/35 R18 SEMI-SLICK | R18 SEMI-SLICK, size unrestricted |')
where id = 1;
