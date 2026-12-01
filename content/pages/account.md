---
id: buffit.account
title: BUFF IT ID — единый вход в сервисы
description: BUFF IT ID на auth.yokhan.xyz: единый вход для Fitness APP, SmartCart, CONNECT, Coach, Day Flow и сервисов BUFF IT.
route: /account.html
ogImage: /og/account.jpg
ogAlt: "BUFF IT ID — единый вход в сервисы"
---

<LandingPageHero
  sectionId="account-hero"
  category="BUFF IT ID"
  description="Аккаунт создаётся на auth.yokhan.xyz и открывает подключённые сервисы без повторного ввода пароля в том же браузере. Статический сайт не хранит пароли и токены."
  actionLabel="Войти через BUFF IT ID"
  actionHref="https://fitness.yokhan.xyz/auth?mode=login&returnTo=%2Fhome"
  imageSrc="/landing-media/app-desktop.avif"
  imageAlt="Единый вход BUFF IT ID для сервисов экосистемы"
>

```yaml titleLines
- Один вход
- для сервисов BUFF IT
```

```yaml supportLines
- Вход один раз через BUFF IT ID на auth.yokhan.xyz — без повторного пароля в подключённых сервисах.
- Fitness APP, SmartCart, CONNECT, Coach и Day Flow используют общую сессию.
```

</LandingPageHero>

<LandingCardSection
  sectionId="services"
  eyebrow="Доступы"
  title="Куда можно идти после входа"
  description="Первый вход на auth.yokhan.xyz создаёт общую сессию. После этого подключённые веб-сервисы на yokhan.xyz открываются тем же аккаунтом."
  presentation="grid-3"
>

```yaml items
- eyebrow: FITNESS APP
  title: Тренировки и прогресс
  description: Основное тренировочное приложение, программы, Fitness Pass и гостевой режим.
  variant: route
  actionLabel: Открыть Fitness APP
  actionHref: https://fitness.yokhan.xyz/home
- eyebrow: FOOD / SmartCart
  title: Питание и корзина
  description: Меню на неделю и общий список продуктов. Использует тот же BUFF IT ID.
  variant: route
  actionLabel: Открыть SmartCart
  actionHref: https://kitchen.yokhan.xyz/
- eyebrow: CONNECT
  title: Созвоны и разборы
  description: Видеокомнаты для онлайн-тренировок и вводных созвонов с тренером.
  variant: route
  actionLabel: Открыть CONNECT
  actionHref: https://connect.yokhan.xyz/
- eyebrow: COACH
  title: Кабинет тренера
  description: Рабочее пространство тренера и ведение клиентов в системе BUFF IT.
  variant: route
  actionLabel: Открыть Coach
  actionHref: https://coach.yokhan.xyz/
- eyebrow: DAY FLOW
  title: Рутины и маршрут дня
  description: Трекер привычек и ритма дня с автоматическим восстановлением сессии BUFF IT ID.
  variant: route
  actionLabel: Открыть Day Flow
  actionHref: https://yokhan.xyz/dayflow/
- eyebrow: GUIDE
  title: Материалы и спокойный старт
  description: Открытый гайд по тренировкам, разминке и базовым принципам нагрузки.
  variant: route
  actionLabel: Открыть GUIDE
  actionHref: https://yokhan.xyz/guide/
```

</LandingCardSection>

<LandingCardSection
  sectionId="account-flow"
  eyebrow="Как это работает"
  title="Три шага единого входа"
  presentation="grid-3"
>

```yaml items
- eyebrow: "01"
  title: Войти на auth.yokhan.xyz
  description: Пароль вводится только на защищённом сервере авторизации BUFF IT ID. Сайт yokhan.xyz не хранит учётные данные.
  variant: detail
- eyebrow: "02"
  title: Открыть нужный сервис
  description: Fitness APP, SmartCart, CONNECT, Coach и Day Flow видят активную сессию в браузере и входят без новой формы.
  variant: detail
- eyebrow: "03"
  title: Управлять профилем в одном месте
  description: Смена пароля, устройства и настройки безопасности доступны в консоли аккаунта auth.yokhan.xyz.
  variant: detail
  actionLabel: Настройки BUFF IT ID
  actionHref: https://auth.yokhan.xyz/realms/yokhan/account/
```

</LandingCardSection>

<LandingCta
  sectionId="account-cta"
  eyebrow="BUFF IT ID"
  title="Войти один раз через BUFF IT ID"
  description="После авторизации на auth.yokhan.xyz сервисы экосистемы открываются без повторного ввода пароля в том же браузере."
  actionLabel="Открыть BUFF IT ID"
  actionHref="https://auth.yokhan.xyz/realms/yokhan/account/"
  secondaryActionLabel="Перейти в Fitness APP"
  secondaryActionHref="https://fitness.yokhan.xyz/home"
/>

<LandingHomeFooter
  description="Тренировки, вкусное и здоровое питание, консультации — в одной системе с Игорем Назаровым."
  legal="Тренировочная система не заменяет медицинскую помощь."
>

```yaml groups
- id: training
  label: Тренировки
  links:
    - id: programs
      label: Все программы
      actionRef: programs
    - id: coaching
      label: Занятия с тренером
      actionRef: coaching
    - id: safety
      label: Безопасность
      actionRef: safety
- id: app
  label: APP
  links:
    - id: guest-trial
      label: Попробовать без регистрации
      actionRef: guestTrial
    - id: login
      label: Войти
      actionRef: login
- id: services
  label: Сервисы и портфолио
  links:
    - id: calls
      label: Видеозвонки CONNECT
      actionRef: calls
    - id: portfolio
      label: Портфолио
      actionRef: portfolio
    - id: projects
      label: Все проекты BUFF IT
      actionRef: projects
    - id: contact
      label: Связаться с Игорем
      actionRef: contact
```

</LandingHomeFooter>
